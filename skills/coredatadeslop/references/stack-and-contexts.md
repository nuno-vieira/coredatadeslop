# Stack setup, contexts, merge policies, and store topology

A clean Core Data stack makes the safe path the default for every caller: every context gets the right merge policy, author, and lifecycle guarantees automatically.

## Contents

1. [Encapsulating the stack and store loading (#12)](#encapsulating-the-stack-and-store-loading-12)
2. [Consistent merge policies across all contexts (#13)](#consistent-merge-policies-across-all-contexts-13)
3. [Change merging, context naming, and transaction authors (#14)](#change-merging-context-naming-and-transaction-authors-14)
4. [Query generation pinning and WAL growth (#15)](#query-generation-pinning-and-wal-growth-15)
5. [Child contexts, App Groups, and file protection (#16)](#child-contexts-app-groups-and-file-protection-16)

## Encapsulating the stack and store loading (#12)

Configure `persistentStoreDescriptions` **before** calling `loadPersistentStores`. Options set afterward are silently ignored.

```swift
// Mark `nonisolated` so overrides still compile cleanly under Swift 6.2 `-default-isolation MainActor`.
nonisolated final class AppPersistentContainer: NSPersistentContainer, @unchecked Sendable {
    // Also applies automatically to `performBackgroundTask`, which delegates to `newBackgroundContext()`.
    override func newBackgroundContext() -> NSManagedObjectContext {
        let context = super.newBackgroundContext()
        context.name = "AppBackgroundContext"
        context.transactionAuthor = "MainApp.Background"
        context.mergePolicy = NSMergePolicy.mergeByPropertyObjectTrump
        context.automaticallyMergesChangesFromParent = false // opt-in for long-lived contexts only
        return context
    }
}
```

### Async store loading (no race against UI reads)

`loadPersistentStores(completionHandler:)` is marked `NS_SWIFT_DISABLE_ASYNC` in Apple's SDK because the completion handler is invoked **once per store description**!

```swift
// Bad: unguarded continuation crashes with "continuation resumed more than once" if container has > 1 store description!
extension NSPersistentContainer {
    func loadUnsafe() async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            self.loadPersistentStores { _, error in
                if let error { continuation.resume(throwing: error) }
                else { continuation.resume() }
            }
        }
    }
}

// Good (single-store): assert exactly one store description before bridging to a single continuation
extension NSPersistentContainer {
    func loadSingleStore() async throws {
        precondition(persistentStoreDescriptions.count == 1)
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            self.loadPersistentStores { _, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume()
                }
            }
        }
    }
}
```

- **Multi-store warning:** If `persistentStoreDescriptions.count > 1`, `loadPersistentStores` calls the completion handler once **per description**; count remaining completions (or iterate `addPersistentStore(with:)` per description) before resuming a continuation!
- **Wait before serving reads:** Never execute fetches on `viewContext` before `loadPersistentStores` completes (unless `description.shouldAddStoreAsynchronously == false`, the default — even then, check `error` before exposing the container).
- **Find:** `setOption(... forKey:)` called *after* `loadPersistentStores`; `withCheckedThrowingContinuation` wrapping `loadPersistentStores` without guarding `persistentStoreDescriptions.count == 1` on a multi-store container; `NSPersistentContainer` configured inline inside `AppDelegate` with no DI seam for testing.
- **Clear:** Single-store containers with `shouldAddStoreAsynchronously == false` that verify `persistentStoreDescriptions.count == 1` and handle errors before passing the stack to UI.

## Consistent merge policies across all contexts (#13)

`container.newBackgroundContext()` (which `container.performBackgroundTask` also calls internally) creates contexts with `NSMergePolicy.error` by default. Setting `viewContext.mergePolicy` does **not** inherit to background contexts. Always use the Swift 6-safe `NSMergePolicy.*` static properties — legacy global `var` constants like `NSMergeByPropertyObjectTrumpMergePolicy` fail Swift 6 strict concurrency.

| Merge policy (Swift 6 safe) | Behavior on conflict | Best for |
| --- | --- | --- |
| `NSMergePolicy.mergeByPropertyObjectTrump` | In-memory property changes win over store | Server-sync imports, user-edit upserts, unique-constraint upserts with complete payloads |
| `NSMergePolicy.mergeByPropertyStoreTrump` | Existing store values win over in-memory | Keeping existing store data when importing supplemental/lower-priority facts |
| `NSMergePolicy.overwrite` | Whole in-memory object replaces whole store row | Full-row authoritative replacement (risks clobbering concurrent edits to other columns) |
| `NSMergePolicy.rollback` | Discard in-memory changes, keep store | Speculative/cache-only contexts |
| `NSMergePolicy.error` (default) | Throws `NSMergeConflict` / `managedObjectConstraintMerge` | Explicit custom conflict resolution |

- **Find:** `viewContext.mergePolicy = ...` without a matching override in `newBackgroundContext()`; legacy global `NSMergeByPropertyObjectTrumpMergePolicy` / `NSErrorMergePolicy` `var`s in Swift 6 targets; `NSMergePolicy.overwrite` used where two writers touch different columns of the same entity.
- **Clear:** Custom `nonisolated` `NSPersistentContainer` subclass overriding `newBackgroundContext()` (which automatically covers `performBackgroundTask` too).

## Change merging, context naming, and transaction authors (#14)

- **View context:** Set `viewContext.automaticallyMergesChangesFromParent = true`, `viewContext.name = "ViewContext"`, and `viewContext.transactionAuthor = "<TargetName>.View"`.
- **Short-lived background contexts:** Leave `automaticallyMergesChangesFromParent = false` on ephemeral `performBackgroundTask` contexts (avoids useless merge overhead for a context about to deallocate). Enable it only on long-lived background contexts that retain objects across saves.
- **Avoid double-merging:** Do not register a manual `NSManagedObjectContextDidSave` → `viewContext.mergeChanges(fromContextDidSave:)` observer if `viewContext.automaticallyMergesChangesFromParent` is already `true` — doing both merges every save twice and causes duplicate UI updates.
- **Transaction authors:** Set a distinct `transactionAuthor` on every app target (main app, share extension, widget, notification service extension) and subsystem (sync importer vs UI) so Persistent History Tracking can filter out self-originated transactions.
- **Find:** Both `automaticallyMergesChangesFromParent = true` AND manual `mergeChanges(fromContextDidSave:)` on the same context; `NSPersistentHistoryTrackingKey` enabled while contexts leave `transactionAuthor == nil`.
- **Clear:** Manual `NSManagedObjectContext.mergeChanges(fromRemoteContextSave:into:)` used for **batch requests** or **remote history transactions**, which `automaticallyMergesChangesFromParent` does NOT automatically ingest on its own without history/remote-save merging.

## Query generation pinning and WAL growth (#15)

On a WAL SQLite store, pinning `viewContext` to a query generation gives UI reads a consistent snapshot so an object whose row a background save deleted doesn't turn blank mid-read:

```swift
try viewContext.setQueryGenerationFrom(.current)
```

**The trap:** SQLite cannot checkpoint WAL frames newer than the oldest active reader's query generation.
- If `viewContext` pins `.current` once at launch and never advances (for instance, when `automaticallyMergesChangesFromParent` is `false` or no merges arrive during heavy background writes), the `.sqlite-wal` file grows unboundedly and slows every read.
- When `automaticallyMergesChangesFromParent == true`, Core Data automatically advances `viewContext`'s pinned generation on merges. On custom/background pinned contexts, explicitly re-pin `try context.setQueryGenerationFrom(.current)` or unpin with `try context.setQueryGenerationFrom(nil)` once the read snapshot finishes.
- **Find:** `setQueryGenerationFrom(.current)` on a background context with no matching unpin (`setQueryGenerationFrom(nil)`) or advance, or on a `viewContext` with `automaticallyMergesChangesFromParent == false`.
- **Clear:** `viewContext.setQueryGenerationFrom(.current)` paired with `automaticallyMergesChangesFromParent = true` (or explicit advancement on history merge).

## Child contexts, App Groups, and file protection (#16)

### Child contexts

A child context (`child.parent = viewContext`) is useful as a scratchpad for cancellable multi-field forms. Remember:
- Calling `try child.save()` **only pushes changes into `parent`** — nothing is written to SQLite until `parent.save()` also runs!
- Deleting or inserting in a child context without saving the parent drops edits on app termination.
- Avoid deep parent/child chains (`grandchild -> child -> view -> privateWriter`) unless measured necessary; sibling contexts against one `NSPersistentStoreCoordinator` (with `NSPersistentContainer`) are simpler and avoid blocking the main queue during disk writes.

### App Groups & extensions

When sharing a Core Data store between a main app and extensions (Share, Widget, Notification Service):
1. Point every target's `NSPersistentStoreDescription(url:)` at `FileManager.default.containerURL(forSecurityApplicationGroupIdentifier:)`.
2. Enable `NSPersistentHistoryTrackingKey` and `NSPersistentStoreRemoteChangeNotificationPostOptionKey` in **all** targets (not just the main app!).
3. Assign a unique `transactionAuthor` per target and store each target's last `NSPersistentHistoryToken` in shared App Group storage (never per-target `UserDefaults.standard`) so the history cleaner can compute the oldest token across all targets.
4. Set `NSPersistentStoreFileProtectionKey`: `.completeUntilFirstUserAuthentication` (default on modern iOS) allows background/extension access after first unlock; `.complete` causes background fetches and push extensions to fail while the device is locked!

- **Find:** `childContext.save()` without a subsequent `parentContext.save()`; App Group store missing `NSPersistentHistoryTrackingKey` in an extension target; `UserDefaults.standard` used for cross-target history tokens; `FileProtectionType.complete` on a store accessed by background tasks or notification/widget extensions.
- **Clear:** Scratchpad child contexts intentionally discarded on cancel without touching the parent.
