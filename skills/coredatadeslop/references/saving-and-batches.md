# Saving, lifecycle hooks, batch operations, and persistent history

Write paths fail silently when saves run unconditionally, errors are ignored with `try?`, lifecycle hooks trigger recursion or irreversible side effects, or batch operations bypass the UI merge pipeline.

## Contents

1. [Conditional saving and avoiding save loops (#22)](#conditional-saving-and-avoiding-save-loops-22)
2. [Error handling and context rollback (#23)](#error-handling-and-context-rollback-23)
3. [Safe `NSManagedObject` lifecycle hooks (#24)](#safe-nsmanagedobject-lifecycle-hooks-24)
4. [Batch operations and what they bypass (#25)](#batch-operations-and-what-they-bypass-25)
5. [Persistent History Tracking pipeline & safe purging (#26)](#persistent-history-tracking-pipeline--safe-purging-26)

## Conditional saving and avoiding save loops (#22)

Calling `context.save()` unconditionally wastes SQLite write locks, triggers merge notifications, and drains battery. `context.hasChanges` also returns `true` for transient-only edits.

Use Core Data's built-in `NSManagedObject.hasPersistentChangedValues` (available since iOS 7 — do **not** shadow it with a custom extension):

```swift
extension NSManagedObjectContext {
    var hasPersistentChanges: Bool {
        !insertedObjects.isEmpty
            || !deletedObjects.isEmpty
            || updatedObjects.contains(where: \.hasPersistentChangedValues)
    }

    func saveIfNeeded() throws {
        guard hasPersistentChanges else { return }
        try save()
    }
}
```

- **Never save inside a loop:** Mutate a chunk (e.g. 200–1,000 objects), call `try context.saveIfNeeded()` once per chunk, and `context.reset()` in background imports.
- **Debounce live UI edits:** Never call `save()` on every keystroke (`onChange` / `textFieldDidChange`); save on commit/focus-loss, debounced idle, and `scenePhase == .background`.
- **Find:** `context.save()` inside `for`/`forEach`/`map`; `save()` called in `TextField` `onChange`; custom extensions redefining `NSManagedObject.hasPersistentChangedValues`.
- **Clear:** Chunked background imports saving every N items (e.g. `index.isMultiple(of: 500)`) followed by `context.reset()`.

## Error handling and context rollback (#23)

Swallowing save errors with `try? context.save()` leaves invalid objects registered in the context — causing **every subsequent save** on that context (even unrelated edits!) to fail with the same validation or merge error.

```swift
do {
    try context.saveIfNeeded()
} catch let error as CocoaError {
    // Log structured details (including NSDetailedErrorsKey for validationMultipleErrors)
    if error.code == .validationMultipleErrors,
       let detailed = error.userInfo[NSDetailedErrorsKey] as? [NSError] {
        // Inspect each error's NSValidationObjectErrorKey / NSValidationKeyErrorKey
    }
    context.rollback() // Restore context to clean state so future saves aren't poisoned
    throw error
}
```

- On a failed single-object edit in `viewContext`, either `context.rollback()` (if no other unsaved user edits exist) or `context.refresh(failedObject, mergeChanges: false)` if none of its relationships changed (or `context.delete(insertedObject)`) to evict only the bad mutation.
- **Find:** `try? context.save()` or empty `catch {}` blocks on persistent writes; `catch` blocks that log and continue without rolling back or resolving the invalid object in a long-lived context.
- **Clear:** Best-effort cache writes on an ephemeral `performBackgroundTask` context that is immediately discarded on error (still log the error for diagnostics).

## Safe `NSManagedObject` lifecycle hooks (#24)

Three classic lifecycle traps corrupt data or crash apps:

1. **Using KVO setters inside `awakeFromInsert()` or `willSave()`:** Calling `self.updatedAt = Date()` inside `willSave()` marks the object dirty again, triggering redundant `willSave()` cycles or KVO storms. Always use `setPrimitiveValue(_:forKey:)`:

```swift
override func awakeFromInsert() {
    super.awakeFromInsert()
    let now = Date()
    setPrimitiveValue(now, forKey: #keyPath(Article.createdAt))
    setPrimitiveValue(now, forKey: #keyPath(Article.updatedAt))
}

override func willSave() {
    super.willSave()
    guard !isDeleted, hasPersistentChangedValues else { return }
    let changedKeys = Set(changedValues().keys)
    // Guard against touching updatedAt if updatedAt was the only key changed
    if changedKeys != [#keyPath(Article.updatedAt)] {
        setPrimitiveValue(Date(), forKey: #keyPath(Article.updatedAt))
    }
}
```

2. **Calling `context.save()` inside `willSave()`:** Causes infinite recursion and stack overflow.
3. **Deleting external files inside `prepareForDeletion()`:** `prepareForDeletion()` runs when `context.delete(obj)` is called — *before* `save()`. If validation fails or the user cancels and rolls back, the file is already gone! Also avoid deleting external files in `willSave()` if the subsequent SQLite commit can still fail; record pending file URLs and remove them *after* `context.save()` succeeds (or reconcile orphaned files in a background sweep).

- **Find:** Direct `self.prop = ...` inside `willSave` with no check that the value differs; `managedObjectContext?.save()` inside `willSave`; `FileManager.default.removeItem` inside `prepareForDeletion`.
- **Clear:** Canceling in-flight network/download tasks inside `prepareForDeletion()`, `setPrimitiveValue` inside `awakeFromInsert`/`willSave`, and a `willSave` setter guarded by an equality check (Apple's documented pattern).

## Batch operations and what they bypass (#25)

`NSBatchInsertRequest` `[iOS 14+]`, `NSBatchUpdateRequest`, and `NSBatchDeleteRequest` run directly in SQLite (10–20× faster, minimal memory). Because they bypass the `NSManagedObjectContext` object graph:

| Behavior | Normal `context.save()` | Batch Request |
| --- | --- | --- |
| Runs on `viewContext` safely? | Lightweight only | **No — background context only** |
| Runs `validateFor*` & lifecycle hooks? | Yes | **No** |
| Can set relationships during insert? | Yes | **No** (set relationships in a follow-up step) |
| Updates in-memory contexts / FRC / `@FetchRequest`? | Yes (via auto-merge) | **No — requires merge or Persistent History** |
| Respects `Deny` / custom deletion rules? | Yes | SQLite handles `Cascade`/`Nullify`; custom logic skipped. A `Deny` match deletes nothing: with `.resultTypeObjectIDs` the result is just empty |

Always merge batch results back into live contexts:

```swift
// Option A: immediate merge via objectIDs (when Persistent History isn't handling it)
let deleteRequest = NSBatchDeleteRequest(fetchRequest: Article.fetchRequest())
deleteRequest.resultType = .resultTypeObjectIDs
if let result = try backgroundContext.execute(deleteRequest) as? NSBatchDeleteResult,
   let deletedIDs = result.result as? [NSManagedObjectID], !deletedIDs.isEmpty {
    NSManagedObjectContext.mergeChanges(
        fromRemoteContextSave: [NSDeletedObjectsKey: deletedIDs],
        into: [container.viewContext]
    )
}
```

- **Related objects:** A batch delete also updates rows related to the deleted ones, and their IDs aren't in the result. If `viewContext` has one loaded, its next save throws 133020 under `NSMergePolicy.error`, so merge the history transaction instead (#26) or set a trump policy on `viewContext`.
- For `NSBatchInsertRequest`: prefer the `managedObjectHandler` closure (`return true` to stop, `return false` to continue) over large `[[String: Any]]` arrays to avoid doubling memory; set `resultType = .objectIDs` if merging manually (`NSInsertedObjectsKey`).
- For `NSBatchUpdateRequest`: use `resultType = .updatedObjectIDsResultType` (`NSUpdatedObjectsKey`) or Persistent History Tracking.
- **Find:** `NSBatchInsertRequest`, `NSBatchUpdateRequest`, or `NSBatchDeleteRequest` executed on `viewContext`, or executed without either (a) `mergeChanges(fromRemoteContextSave:into:)` or (b) enabled Persistent History Tracking + remote-change merger; setting relationships inside an `NSBatchInsertRequest` handler.
- **Clear:** Batch requests executed on a background context in a stack verified to have Persistent History Observer + Merger wired to `viewContext`.

## Persistent History Tracking pipeline & safe purging (#26)

Required whenever an app uses **batch operations**, **App Group extensions**, **multiple coordinators**, or **CloudKit**.

A complete pipeline has **four parts**:
1. **Store options (in every target):** Both `NSPersistentHistoryTrackingKey = true` AND `NSPersistentStoreRemoteChangeNotificationPostOptionKey = true`.
2. **Observer:** Listen to `.NSPersistentStoreRemoteChange` (or `.remoteChange` `AsyncMessage` on iOS 27+) scoped to `container.persistentStoreCoordinator`, debouncing/coalescing bursts on a serial actor or queue.
3. **Fetcher & Merger:**
   - Fetch `NSPersistentHistoryChangeRequest.fetchHistory(after: lastToken)` on a dedicated background context.
   - Filter out your own transactions (`author != myAuthor`) to avoid redundant self-merges (except when batch operations ran under your own author — use a distinct author like `"BatchImporter"` for batch ops so `viewContext` still merges them!).
   - Merge into `viewContext` via `NSManagedObjectContext.mergeChanges(fromRemoteContextSave: transaction.objectIDNotification().userInfo!, into: [viewContext])`. Don't use the instance method `mergeChanges(fromContextDidSave:)` here: it leaves rows changed by a batch update stale, and the next edit throws 133020.
   - Persist `transactions.last?.token` using `NSKeyedArchiver` (`requiringSecureCoding: true`) **only after** the merge succeeds!
4. **Cleaner (purge safely):**
   - Never let history grow forever — SQLite transaction tables (`ZTRANSACTION`, `ZCHANGE`) bloat storage and slow fetches.
   - **Never delete history past the oldest unconsumed token across ALL targets** (main app, share extension, widgets). Persist each target's last token in shared App Group storage and purge `deleteHistory(before: oldestToken)`.
   - **CloudKit warning:** On `NSPersistentCloudKitContainer`, CloudKit itself consumes persistent history to export changes. Never aggressively purge recent history on a CloudKit-backed store before verifying export completion (or avoid manual purging unless bounded safely behind confirmed CloudKit export timestamps).

- **Find:** `NSPersistentHistoryTrackingKey` without `NSPersistentStoreRemoteChangeNotificationPostOptionKey`; `saveLastToken` called *before* merging into `viewContext`; `fetchHistory` filtering `author != "MainApp"` while batch requests also run with `transactionAuthor = "MainApp"` (silently drops batch UI updates!); `deleteHistory(before:)` using a single target's token in a multi-extension app or unconditionally purging on a CloudKit store; missing history cleaner altogether.
- **Clear:** `NSPersistentCloudKitContainer` relying on Core Data's built-in automatic history consumption without manual `deleteHistory` calls, or single-target apps using a dedicated `"BatchImporter"` author and cleaning strictly before the persisted merged token.
