---
name: coredatadeslop
description: Use before writing, reviewing, or refactoring Core Data or SwiftData models (.xcdatamodeld or @Model), NSManagedObject subclasses, NSPersistentContainer, NSPersistentCloudKitContainer, or ModelContainer stacks, fetch requests, batch operations, persistent history, or migrations on iOS, macOS, tvOS, watchOS, and visionOS — even for a single entity or fetch change. Audits a codebase or PR diff for weak model invariants, unsafe migrations, context-confinement and Swift 6 concurrency bugs (including iOS 26/27 Sendable, NotificationCenter Message, ResultsObserver, and HistoryObserver APIs), merge-conflict and lifecycle traps, unmerged batch writes, N+1 faulting, and tests that skip SQLite parity. Not for server-side SQL databases or non-Apple stacks.
license: MIT
argument-hint: "[audit|design] [path-or-diff]"
metadata:
  version: "1.0.0"
  brand: "coredatadeslop.com"
---

# Core Data Deslop (`coredatadeslop.com`)

Core Data Deslop audits and designs Core Data and SwiftData schemas (`.xcdatamodeld` / `@Model`), persistence stacks, concurrency boundaries, migrations, batch pipelines, and queries across iOS, macOS, tvOS, watchOS, and visionOS — covering Apple persistence APIs through iOS 27 / macOS 27 and Swift 6.2+.

| Reference | Covers | Rules |
| --- | --- | --- |
| [model-and-schema.md](references/model-and-schema.md) | Model invariants, validation, single source of truth, derived & composite attributes, delete rules, inverses, unique constraints, `NSSecureCoding` transformables, binary blobs, and attribute types | 1–6 |
| [migrations-and-stores.md](references/migrations-and-stores.md) | Immutable model versions, renaming identifiers, staged migrations `[iOS 17+]`, deferred lightweight cleanup `[iOS 14+]`, store lifecycle & `cachedModelForPersistentStore` `[iOS 26.4+]`, removed ubiquitous keys `[iOS 26+]`, and SQLite test parity | 7–11 |
| [stack-and-contexts.md](references/stack-and-contexts.md) | `NSPersistentContainer` setup, async store loading, merge policy intent, `automaticallyMergesChangesFromParent`, `transactionAuthor`, query generations, child contexts, App Groups, and file protection | 12–16 |
| [threading-and-concurrency.md](references/threading-and-concurrency.md) | Context confinement, the iOS 26 `Sendable` `NSManagedObjectContext` trap, `NSManagedObjectID` handoff, `perform` vs `performAndWait`, banning `@unchecked Sendable` on `NSManagedObject`, DAO/actor boundaries, and iOS 27 typed `NotificationCenter` messages | 17–21 |
| [saving-and-batches.md](references/saving-and-batches.md) | `hasPersistentChangedValues`, atomic unit-of-work saves, lifecycle hooks (`setPrimitiveValue`, `willSave`, `prepareForDeletion`), error handling & rollback, batch requests, and persistent history Observer/Fetcher/Merger/Cleaner | 22–26 |
| [fetches-and-performance.md](references/fetches-and-performance.md) | N+1 fault elimination, `count(for:)` & `NSExpressionDescription`, bounded fetches (`fetchBatchSize`, `fetchLimit`, `propertiesToFetch`), `.xcdatamodel` fetch indexes, index-usable predicates, and memory bounds | 27–30 |

Load only the guides and extension packs the repository uses. Most guide sections end with **Find** (what to search for) and **Clear** (decoys that aren't defects).

- **Extension packs:** [Swift Concurrency & 2025–2026 APIs](references/pack/swift-concurrency-2026.md), [SwiftData (iOS 17–27)](references/pack/swiftdata.md), [CloudKit (`NSPersistentCloudKitContainer`)](references/pack/cloudkit.md), [SwiftUI & UIKit (`@FetchRequest` / FRC)](references/pack/swiftui-and-uikit.md), and [Testing & Diagnostics](references/pack/testing-and-diagnostics.md)

## Audit mode

An audit is read-only: report findings before editing files, never run destructive store resets or delete user `.sqlite` files without sign-off, and inspect `.xcdatamodeld/*/contents` XML directly rather than trusting generated Swift subclasses alone.

1. **Set the scope.** Audit a PR, a branch (`git diff <base>...HEAD`), a model version bump, or a persistence module, plus the `.xcdatamodeld`, stack setup, and callers it touches.
   - Apply every rule, including `[design]` rules, to entities, attributes, relationships, constraints, indexes, and model versions the diff adds.
   - Apply `[audit]` rules to existing schema and code, except when new code starts relying on an existing attribute/relationship or changes its semantics (such as tightening nullability or reusing a column), which gets all rules.
2. **Take inventory.** Record deployment target(s), Swift language mode and `defaultIsolation` setting, Xcode/SDK version, container type (`NSPersistentContainer`, `NSPersistentCloudKitContainer`, or manual `NSPersistentStoreCoordinator`), store types and URLs (local, App Group, multi-store, SwiftData dual-stack), model versions and codegen mode, merge policies per context, `automaticallyMergesChangesFromParent`, persistent history tracking, query generations, and test store type.
   - Check `AGENTS.md`, `CLAUDE.md`, `.swiftlint.yml` custom rules (e.g. Core Data DTO/date rules), launch debug flags (`-com.apple.CoreData.ConcurrencyDebug 1`), and CI migration tests; start with files or entities that bypass shared helpers.
3. **Inspect model changes and pending migrations.** Compare the latest `.xcdatamodel/contents` against the previous shipped version. Verify that shipped `.xcdatamodel` versions were not edited in place, that renames carry `renamingIdentifier`, and that non-lightweight changes use `NSStagedMigrationManager` `[iOS 17+]` or a tested mapping model. Check CloudKit schema rules if `usedWithCloudKit="YES"` is set.
4. **Prioritize where bugs cluster.** In a diff, start with `.xcdatamodeld` diffs, migration code, and background `perform`/`performBackgroundTask` blocks. In a full audit, start with concurrency boundaries (`NSManagedObject` escapes, `@unchecked Sendable`, direct context calls without `perform`), batch requests without history merging, store loading/recovery, and hot list fetches.
5. **Grade and filter findings.**
   - Mark `(confirmed)` when a concrete call path, interleaving, or XML mismatch proves the defect (crash, data loss, silent constraint conflict, thread-confinement violation, unmerged batch write, or unbounded N+1/memory growth).
   - Mark `(lead)` when confirmation depends on dataset size, SQLite query plan (`-com.apple.CoreData.SQLDebug 4`), Instruments profiling, or runtime device state, or when a model safeguard is absent while current writers enforce it in Swift.
   - Add `· rare` when triggering also requires a fault (such as mid-migration kill, concurrent extension write, or low-memory eviction), `· minor` for small impact, and `· pre-existing` in diff audits for defects outside the diff.
   - Report stack-wide misconfigurations (like missing `mergePolicy` on `newBackgroundContext()`) once rather than per call site. Skip vendored code, Xcode-generated `+CoreDataProperties.swift` boilerplate (flag the `.xcdatamodel` instead), and documented trade-offs.
   - Credit existing safeguards (custom SwiftLint rules, `ConcurrencyDebug` in test schemes, migration fixture tests) and mark cleared rules in Coverage. If no demonstrable defect exists, say so without padding.
6. **Write the report** in the [report format](#report-format) below, with file and line links, the smallest in-stack fix, and a Coverage ledger.

## Design mode

Start with the object model and concurrency boundary: when `.xcdatamodeld` enforces invariants and contexts stay strictly confined, app code around Core Data can only be so wrong.

1. State the data invariants, nullability/delete semantics, deployment target, sync topology (local, App Group extensions, CloudKit, or SwiftData coexistence), and primary fetch patterns before defining entities.
2. Pick the simplest model and APIs the deployment target supports (e.g. composite attributes & staged migrations on iOS 17+, `managedObjectID(for:)` on iOS 18+, `cachedModelForPersistentStore` on iOS 26.4+, typed `NotificationCenter` messages on iOS 27+).
3. Design the `.xcdatamodeld` changes, `NSManagedObject` isolation (`nonisolated` under `MainActor` default isolation), context/store entry points, and migration stages.
4. Pair each claimed invariant with one **accept** test and one **reject** test on a real SQLite store (`/dev/null` or temp file, not `NSInMemoryStoreType`); add a multi-version upgrade test over a realistic legacy `.sqlite` fixture when changing an existing model.
5. Add a rollout note whenever changing a CloudKit-synced schema (immutable in Production), App Group shared store, or deferred migration cleanup.

## Rules

Rules tagged `[audit]` apply to all code in scope. Rules tagged `[design]` apply in design mode and to entities/models a diff adds, not as defects in untouched legacy models.

### Model & schema

1. **Enforce invariants in `.xcdatamodeld` and `validateFor*`, not only in UI or Swift wrappers** `[audit]`: Declare non-optionality, min/max/regex validation, unique constraints, and `validateForInsert`/`validateForUpdate`/`validateForDelete` at the model layer so background imports and extensions cannot bypass them. Remember batch requests skip `validateFor*`, and batch updates skip the model's own rules too.
2. **Keep each fact in one place using derived or composite attributes** `[audit]`: Avoid manually synced counters, denormalized parent names, or paired flags (`isVerified` beside `verifiedAt`). Use Core Data derived attributes (`articles.@count`, `category.name`, `canonical:(name)`, `now()`) for store-computed values and composite attributes `[iOS 17+]` for structured value groups.
3. **Declare every relationship's inverse and delete rule deliberately** `[audit]`: Never leave a relationship without an inverse (breaks graph integrity and CloudKit). Choose `Nullify`, `Cascade`, or `Deny` explicitly; never leave `No Action` unless you manually maintain referential integrity, and never `Cascade` from user/config records into financial, audit, or ledger history.
4. **Pair every unique constraint with an explicit merge policy** `[audit]`: Entities with uniqueness constraints fail with `CocoaError.managedObjectConstraintMerge` under the default `NSMergePolicy.error`. Configure the right policy on *every* writing context using the Swift 6-safe `NSMergePolicy` static properties (`NSMergePolicy.mergeByPropertyObjectTrump` for server/upsert wins; `NSMergePolicy.mergeByPropertyStoreTrump` for keeping existing store values). An object-trump upsert through `save()` also resets every attribute and to-one relationship the new object leaves unset, so fetch and update the row (or use `NSBatchInsertRequest`) when the payload is partial — and never add unique constraints to CloudKit-synced configurations.
5. **Use `NSSecureCoding` transformers and external storage for large blobs** `[audit]`: Never leave Transformable attributes on the deprecated/insecure default `NSKeyedUnarchiveFromData` transformer; register an `NSSecureUnarchiveFromDataTransformer` subclass (or `ValueTransformer` using `requiringSecureCoding: true`) before `loadPersistentStores`. Enable "Allows External Storage" (or store file URLs) for blobs exceeding ~100 KB–1 MB instead of bloating SQLite pages.
6. **Choose sound attribute types and model optionality honestly** `[design]`: Use `Decimal` (`NSDecimalNumber`) or integer minor units for money (never `Double`/`Float`), `UUID`/`URI` native types where supported, explicit 64-bit integers when values can overflow `Int32`, and avoid non-optional Swift properties backed by optional `.xcdatamodel` attributes without a real default or migration guarantee.

### Migrations & stores

7. **Never mutate a shipped `.xcdatamodel` version in place** `[audit]`: Every schema change after release requires a new `.xcdatamodel` version in the `.xcdatamodeld` bundle. Keep all historical model versions in the app bundle so upgrading users can migrate from any prior version, and set `renamingIdentifier` on renamed entities, attributes, or relationships so lightweight migration preserves data instead of dropping and recreating columns. Keep that first identifier unchanged in every later version.
8. **Use staged migrations `[iOS 17+]` for non-lightweight schema evolution** `[audit]`: When changes exceed lightweight migration (making an optional attribute non-optional without a static default, splitting/normalizing entities, deduplicating before adding a unique constraint), use `NSStagedMigrationManager` with `NSLightweightMigrationStage` and `NSCustomMigrationStage` (`NSManagedObjectModelReference` + `versionChecksum`) instead of brittle monolithic `NSMappingModel` / `NSEntityMigrationPolicy` passes. Give every shipped version a stage (a store from an unlisted version fails to load), backfill in `willMigrateHandler` (an interrupted `didMigrateHandler` is never retried), keep handlers idempotent/restartable, and use generic `NSManagedObject` KVC inside stage handlers.
9. **Defer expensive lightweight cleanup on large stores** `[design]`: When dropping attributes/relationships or rebuilding indexes on large user stores, enable `NSPersistentStoreDeferredLightweightMigrationOptionKey` `[iOS 14+]` so launch stays fast, inspect store metadata for pending work, and finish cleanup via `finishDeferredLightweightMigration()` or `finishDeferredLightweightMigrationTask()` in a `BGProcessingTask`.
10. **Handle store load errors, destruction, and 2026 SDK changes safely** `[audit]`: Never `fatalError` blindly on `loadPersistentStores` in production without distinguishing recoverable states (disk full, data protection locked before first unlock, corrupted store). Never unlink `.sqlite` files directly with `FileManager` while a store may be open — use `destroyPersistentStore` / `replacePersistentStore`. Use `NSPersistentStoreCoordinator.cachedModelForPersistentStore(at:options:)` `[iOS 26.4+]` to inspect a store's model without warming the stack, and remove all `NSPersistentStoreUbiquitous*` keys (hard-removed in iOS/macOS 26 SDK).
11. **Test against SQLite, not only `NSInMemoryStoreType`** `[audit]`: `NSInMemoryStoreType` silently skips unique-constraint SQLite semantics, batch requests, persistent history tracking, query generations, and SQLite predicate behavior. Use `NSSQLiteStoreType` at `/dev/null` for fast isolated tests (constraints, batch ops, history) and a unique temp `.sqlite` file for query generations, persistence, and multi-version migration tests — always backed by one shared `NSManagedObjectModel` instance.

### Stack & contexts

12. **Encapsulate the stack and gate access until stores finish loading** `[audit]`: Configure store descriptions (history tracking, migration options, CloudKit options, read-only, file protection) *before* `loadPersistentStores`. Bridge `loadPersistentStores` with `withCheckedThrowingContinuation` for async initialization, never fire fetches before the completion handler runs, and support dependency injection for testing.
13. **Configure merge policies deliberately on every context** `[audit]`: `NSPersistentContainer.newBackgroundContext()` (which `performBackgroundTask` also calls internally) returns fresh contexts defaulting to `NSMergePolicy.error` — configuring only `viewContext.mergePolicy` leaves background writers crashing on conflicts. Override `newBackgroundContext()` in a `nonisolated` `NSPersistentContainer` subclass to apply consistent `NSMergePolicy.*` policies, names, and `transactionAuthor`s automatically across all background contexts.
14. **Wire change merging and transaction authors consistently** `[audit]`: Set `automaticallyMergesChangesFromParent = true` on `viewContext` (and long-lived background contexts that must stay fresh), assign distinct `context.name` and `context.transactionAuthor` values per subsystem and app extension, and avoid redundant manual `mergeChanges(fromContextDidSave:)` listeners on contexts that already auto-merge.
15. **Pin query generations intentionally and unpin/advance them** `[audit]`: Call `viewContext.setQueryGenerationFrom(.current)` to prevent blanked-out deleted objects and inconsistent snapshots during concurrent background writes, but advance or release the generation when merging changes — a pinned generation that never advances prevents SQLite WAL checkpointing and grows the `-wal` file unboundedly.
16. **Scope child contexts, App Groups, and file protection carefully** `[design]`: Remember saving a child context only pushes changes to its parent, never to disk (parent must also save). For App Group stores shared with extensions, place the SQLite store in the shared container URL, enable Persistent History Tracking + remote change notifications, and verify `NSPersistentStoreFileProtectionKey` matches background execution needs (`completeUntilFirstUserAuthentication` for background/extension access).

### Threading & concurrency

17. **Respect context confinement — don't be fooled by iOS 26's `Sendable` `NSManagedObjectContext`** `[audit]`: In iOS 26 / Xcode 26+, `NSManagedObjectContext` is annotated `NS_SWIFT_NONISOLATED NS_SWIFT_SENDABLE` so you can pass a context across isolation domains to invoke `perform` / `performAndWait`. Calling `fetch`, `save`, `insert`, `delete`, or mutating context properties directly from another thread still violates confinement and corrupts state — Swift 6.2+ will no longer warn you. Always wrap work in `perform` (or isolate `viewContext` strictly to `@MainActor`).
18. **Never pass `NSManagedObject` across contexts or tasks; hand off permanent `NSManagedObjectID`s or `Sendable` DTOs** `[audit]`: `NSManagedObject` is `NS_SWIFT_NONSENDABLE`. Never capture or return an `NSManagedObject` out of `backgroundContext.perform` or `performBackgroundTask` (also causes use-after-context-dealloc). Call `obtainPermanentIDs(for:)` or `save()` before handing off an `objectID` (temporary IDs fail to resolve in other contexts), and resolve with `try context.existingObject(with:)` instead of `object(with:)` when the row may have been deleted. Use `coordinator.managedObjectID(for:)` `[iOS 18+]` for string-encoded IDs.
19. **Prefer `async perform` over `performAndWait`, and never block the main thread** `[audit]`: Calling `backgroundContext.performAndWait` from `@MainActor` stalls the UI and can deadlock if the background queue waits on the main thread (or on a shared coordinator lock). Use `await context.perform { ... }` (note `schedule: .immediate` vs `.enqueued` `[iOS 15+]`) and reserve `performAndWait` for synchronous bridging where reentrancy and lock ordering are proven safe.
20. **Never slap `@unchecked Sendable` onto `NSManagedObject` subclasses** `[audit]`: Suppressing Swift 6 diagnostics with `extension MyEntity: @unchecked Sendable {}` hides real data races. Under Swift 6.2 `defaultIsolation(MainActor)`, prefer Manual/None codegen with explicit `nonisolated` `NSManagedObject` subclasses (or Xcode 26+ SDK headers where `NSManagedObject` is `NS_SWIFT_NONISOLATED NS_SWIFT_NONSENDABLE`). Keep custom `SerialExecutor` actors only when a dedicated single background context must expose an actor API; otherwise use a clean `CoreDataStore` facade.
21. **Use typed `NotificationCenter` messages `[iOS 27+]` and match actor isolation to payload safety** `[design]`: On iOS 27 / macOS 27+, replace stringly-typed `Notification.userInfo` observers with Core Data's typed `MainActorMessage` / `AsyncMessage` types (`.remoteChange`, `.eventChanged`, `.didSaveObjectIDsAsync`, `.didMergeChangesAsync`, `.didSave`, `.objectsDidChange`). Never observe `MainActorMessage` types carrying `NSManagedObject` sets (`.didSave`, `.objectsDidChange`) for background contexts — use `.didSaveObjectIDsAsync` / `.didMergeChangesAsync` instead.

### Saving & batches

22. **Save only when persistent changes exist, and never save inside a loop** `[audit]`: Guard saves with `context.insertedObjects`, `deletedObjects`, and `updatedObjects.contains(where: \.hasPersistentChangedValues)` (built-in since iOS 7; do not shadow it) so transient edits and no-op saves don't hit disk or spam notifications. Debounce high-frequency text/UI edits and batch loop mutations into a single save per chunk.
23. **Handle save errors explicitly and recover context state** `[audit]`: Never swallow `try? context.save()` on writes users or sync pipelines depend on. Inspect `CocoaError` Core Data codes (including `validationMultipleErrors` -> `NSDetailedErrorsKey`, `managedObjectConstraintMerge` -> `NSPersistentStoreSaveConflictsErrorKey` as `[NSConstraintConflict]`), and call `context.rollback()` or `context.refresh(obj, mergeChanges: false)` when leaving dirty invalid objects in a shared context would poison every subsequent save.
24. **Write safe `NSManagedObject` lifecycle hooks** `[audit]`: Inside `awakeFromInsert()` and `willSave()`, use `setPrimitiveValue(_:forKey:)` (never KVO-triggering property setters that mark the object dirty again), never call `context.save()` inside `willSave()` (infinite recursion), and never delete external files or fire irreversible side effects inside `prepareForDeletion()` (a rolled-back delete leaves orphaned state — delete files only after commit or in a reconciled cleanup pass).
25. **Account for everything batch requests bypass** `[audit]`: `NSBatchInsertRequest` `[iOS 14+]`, `NSBatchUpdateRequest`, and `NSBatchDeleteRequest` execute directly in SQLite: they run on background contexts only, cannot set relationships during batch insert, skip `validateFor*` and lifecycle hooks (`willSave`/`prepareForDeletion`), and **never** update in-memory contexts automatically. Always either request `.resultTypeObjectIDs` / `.updatedObjectIDsResultType` and call `NSManagedObjectContext.mergeChanges(fromRemoteContextSave:into:)` OR drive UI updates via Persistent History Tracking.
26. **Complete the Persistent History pipeline — and purge history safely** `[audit]`: Enabling `NSPersistentHistoryTrackingKey` without `NSPersistentStoreRemoteChangeNotificationPostOptionKey`, a persisted `NSPersistentHistoryToken` per target, author filtering (`author != ...`), and periodic purging leaks unbounded SQLite space (or drops updates). Never purge persistent history past the oldest unconsumed token across *all* targets (main app, extensions, widgets) — and on CloudKit-backed stores, never delete history that `NSPersistentCloudKitContainer` has not finished exporting.

### Fetches & performance

27. **Eliminate N+1 faulting and per-item fetch loops** `[audit]`: Accessing a relationship inside a loop over fetched objects fires one SQLite round trip per parent. Set `fetchRequest.relationshipKeyPathsForPrefetching = [...]` for relationships read during iteration, and replace `for id in ids { fetch(...) }` loops with a single `IN %@` fetch (chunked if huge).
28. **Push counts, existence checks, and aggregates into SQLite** `[audit]`: Never fetch full `NSManagedObject` arrays just to read `.count`, `.isEmpty`, or `.reduce(...)`. Use `context.count(for:)` for counts (with `fetchLimit = 1` for existence checks), `resultType = .managedObjectIDResultType` when only IDs are needed, and `resultType = .dictionaryResultType` + `NSExpressionDescription` (`@sum`, `@min`, `@max`, `@avg`, `count:`, `propertiesToGroupBy`) for aggregates.
29. **Bound every list fetch and control memory on bulk work** `[audit]`: Set `fetchBatchSize` (typically 20–50) on list/FRC fetches, `fetchLimit` on top-N/single-row fetches, and explicit `sortDescriptors` for deterministic results. Know that `propertiesToFetch` on `.managedObjectResultType` creates partial faults (touching an unfetched property fires a full fault); use `.dictionaryResultType` for strict column projections. During large background imports, wrap chunks in `autoreleasepool`, save in chunks, and call `context.reset()` to reclaim memory.
30. **Index queried columns in `.xcdatamodel` and write index-usable predicates** `[audit]`: Add Fetch Indexes (`NSFetchIndexDescription`) in `.xcdatamodel` for hot filter, sort, and lookup attributes (especially composite indexes with equality keys before range/sort keys). An index alone doesn't change the entity's version hash, so set a new hash modifier with it or existing stores never get the index. Avoid `CONTAINS[cd]` or `MATCHES` scans on large unindexed text columns — index a derived `canonical:(name)` attribute and query with `BEGINSWITH[n]` (plain `BEGINSWITH` calls `NSCoreDataStringSearch` and skips the index; use `NSCoreDataCoreSpotlightDelegate` / FTS for full-text search). Keep heavy fetches off `viewContext`, and never specify an `NSFetchedResultsController` `cacheName` when predicates or sort descriptors mutate without calling `deleteCache(withName:)`.

## Report format

Use this structure for audit reports:

```text
### Stack Inventory
Deployment target & Swift mode · Container & store types · Model versions & codegen · Contexts & merge policies · History tracking & query generations · CloudKit / SwiftData interop · Test store & tripwires observed

### Findings (ordered by demonstrated impact)
Verdict: <one line on the persistence layer's overall soundness>
- `path/to/File.swift:line` (#N, confirmed | lead [· rare] [· minor] [· pre-existing]) — **<Rule title>**: Triggering call path or interleaving → consequence → smallest in-stack fix → verification.
- `Model.xcdatamodeld/Model v3.xcdatamodel/contents:line ← Store.swift:line` (#N+#M, confirmed) — **<Rule title>**: …
- `path:line` (#—, lead · pre-existing) — **<Defect no rule names>**: …

### Coverage
- Scanned: <files, .xcdatamodeld versions, or diff range>
- Full standard applied to: <entities, models, and files the diff adds>; audit rules only: <existing entities/code touched>
- Pending model / migration changes: <version diff and how compatibility was verified>
- Inspected & cleared: <specific decoys and sites checked>
- Cleared by tripwire: <rule → SwiftLint rule, ConcurrencyDebug flag, or test suite that enforces it>
- Pattern sweep only: <rules covered by search rather than full read>
- Unknowns that could change verdicts: <none, or the exact missing fact such as dataset size, CloudKit Production state, or SQLDebug plan>
```
