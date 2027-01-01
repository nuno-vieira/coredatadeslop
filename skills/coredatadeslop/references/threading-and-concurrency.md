# Threading and Swift Concurrency (through iOS 26–27 / Swift 6.2+)

Core Data's thread-confinement law has never relaxed — even as iOS 26 and Swift 6.2 changed what the compiler accepts. See [pack/swift-concurrency-2026.md](pack/swift-concurrency-2026.md) for the complete 2025–2026 SDK annotation matrix and custom executor patterns.

## Contents

1. [Context confinement & the iOS 26 `Sendable` `NSManagedObjectContext` trap (#17)](#context-confinement--the-ios-26-sendable-nsmanagedobjectcontext-trap-17)
2. [`NSManagedObjectID` handoff, temporary IDs, and `existingObject(with:)` (#18)](#nsmanagedobjectid-handoff-temporary-ids-and-existingobjectwith-18)
3. [`async perform` vs `performAndWait` (#19)](#async-perform-vs-performandwait-19)
4. [No `@unchecked Sendable` on `NSManagedObject` & `defaultIsolation(MainActor)` (#20)](#no-unchecked-sendable-on-nsmanagedobject--defaultisolationmainactor-20)
5. [Typed `NotificationCenter` messages `[iOS 27+]` (#21)](#typed-notificationcenter-messages-ios-27-21)

## Context confinement & the iOS 26 `Sendable` `NSManagedObjectContext` trap (#17)

Starting in **iOS 26 / macOS 26 (Xcode 26, beta 5+)**, Apple annotated Core Data headers:
- `NSManagedObjectContext`: `NS_SWIFT_NONISOLATED NS_SWIFT_SENDABLE`
- `NSManagedObject`: `NS_SWIFT_NONISOLATED NS_SWIFT_NONSENDABLE`
- `perform` / `performAndWait` / `performBlock` / `performBlockAndWait`: require `@Sendable` closures (`@preconcurrency nonisolated`)

**The new 2026 footgun:** Because `NSManagedObjectContext` is now `Sendable` and its `fetch`/`count`/`save` methods are `nonisolated`, Swift 6.2+ **compiles without warning** when you pass a background context across an actor/task and call methods on it directly outside `perform`:

```swift
// Bad: COMPILES in Xcode 26 / Swift 6.2+, CRASHES or corrupts SQLite at runtime!
func importItems(using backgroundContext: NSManagedObjectContext) async throws {
    let items = try backgroundContext.fetch(Item.fetchRequest()) // WRONG THREAD!
    items.forEach { $0.synced = true }
    try backgroundContext.save()                                 // WRONG THREAD!
}

// Good: route every background context touch through async perform
func importItems(using backgroundContext: NSManagedObjectContext) async throws {
    try await backgroundContext.perform {
        let items = try backgroundContext.fetch(Item.fetchRequest())
        items.forEach { $0.synced = true }
        if backgroundContext.hasChanges {
            try backgroundContext.save()
        }
    }
}
```

- `NSManagedObjectContext` is `Sendable` **solely** so you can pass the reference to invoke `perform` / `performAndWait` from any isolation domain.
- `viewContext` (`mainQueueConcurrencyType`) may be touched directly only on `@MainActor`; everywhere else, use `await viewContext.perform { ... }`.
- Always enable `-com.apple.CoreData.ConcurrencyDebug 1` in debug and test schemes to crash immediately on any confinement violation.
- **Find:** Direct calls to `.fetch(`, `.count(for:`, `.save(`, `.insert(`, `.delete(`, `.execute(`, `.reset(`, or `.object(with:` on a `privateQueueConcurrencyType` context outside a `perform` / `performAndWait` / `performBackgroundTask` closure, or on `viewContext` from a non-`@MainActor` `async` function.
- **Clear:** Direct calls on `viewContext` inside a `@MainActor`-isolated function or type, or calls inside a custom actor whose `SerialExecutor` enqueues jobs on that exact context's `perform`.

## `NSManagedObjectID` handoff, temporary IDs, and `existingObject(with:)` (#18)

Never pass or return an `NSManagedObject` across contexts, threads, or Swift concurrency isolation boundaries.

```swift
// Bad 1: returning [Article] out of a background perform — crosses context AND context deallocates!
func loadArticles() async throws -> [Article] {
    let context = container.newBackgroundContext()
    return try await context.perform {
        try context.fetch(Article.fetchRequest()) // Use-after-context-dealloc + wrong thread!
    }
}

// Good 1: return NSManagedObjectIDs (Sendable) or Sendable value DTOs
func loadArticleIDs() async throws -> [NSManagedObjectID] {
    try await container.performBackgroundTask { context in
        let request = NSFetchRequest<NSManagedObjectID>(entityName: "Article")
        request.resultType = .managedObjectIDResultType
        return try context.fetch(request)
    }
}
```

Three recurring `NSManagedObjectID` traps:

1. **Temporary object IDs:** A newly inserted `NSManagedObject`'s `objectID.isTemporaryID` is `true` until `context.save()` or `try context.obtainPermanentIDs(for: [obj])` runs. Saving a *child* context doesn't make it permanent. Passing a temporary ID to another context fails to resolve!
2. **`object(with:)` vs `existingObject(with:)`:** `context.object(with: id)` **never throws** — if the row was deleted in another context, it still returns a fault, and by default (`shouldDeleteInaccessibleFaults == true`) reading it gives `nil`/`0` for every attribute and `isDeleted == true` instead of an error. Use `try context.existingObject(with: id)` whenever the object might have been deleted, or `registeredObject(for: id)` to check only already-loaded objects.
3. **String-encoded object IDs `[iOS 18+]`:** When restoring an object ID persisted as a URI string (e.g. from deep links or Spotlight), use `coordinator.managedObjectID(for: uriString)` `[iOS 18+]` (or `URL(string:)` → `coordinator.managedObjectID(forURIRepresentation:)` on older OSes).

- **Find:** `perform { ... -> [SomeManagedObject] }` or `performBackgroundTask` returning an `NSManagedObject` subclass; `objectID` passed across contexts before `save()`/`obtainPermanentIDs(for:)`; `context.object(with:)` followed by unguarded property reads on cross-context IDs.
- **Clear:** `context.perform` returning `NSManagedObjectID`, `[NSManagedObjectID]`, primitives, or immutable `Sendable` DTO structs materialized inside `perform`; `viewContext.object(with:)` inside a pinned query generation where deletion is impossible.

## `async perform` vs `performAndWait` (#19)

- **Prefer `await context.perform { ... }` `[iOS 15+]`:** Non-blocking, returns a `Sendable` value, and avoids deadlocks.
  - Default `schedule: .immediate` runs immediately if already on the context's queue; pass `schedule: .enqueued` to always queue at the tail of the context's FIFO queue (useful for ordering after earlier async work).
- **Avoid `backgroundContext.performAndWait` from `@MainActor`:** It synchronously blocks the main thread until the background queue drains and finishes disk I/O — causing hitches, watchdog kills, or deadlocks if the background queue synchronously dispatches back to main.
- **Never `await` inside a `perform` closure:** `context.perform` takes a synchronous closure; never spawn an unstructured `Task { ... }` inside `perform` that captures `NSManagedObject`s from that context (the task runs *after* `perform` exits on an arbitrary thread!).
- **Find:** `.performAndWait` called from `@MainActor`, UI callbacks, or SwiftUI view actions; `Task { ... }` inside `context.perform { ... }` capturing managed objects or `context`.
- **Clear:** `context.performAndWait` inside synchronous ObjC/delegate callbacks (e.g. `NSCustomMigrationStage` handlers or synchronous test assertions) where lock order cannot invert back onto the calling queue.

## No `@unchecked Sendable` on `NSManagedObject` & `defaultIsolation(MainActor)` (#20)

- **Never conform `NSManagedObject` to `@unchecked Sendable`:** Managed objects have mutable faulted state coupled to their context's queue; silencing Swift 6 turns compile-time safety into runtime crashes and memory corruption.
- **Swift 6.2 `defaultIsolation(MainActor)`:** Under module-wide `@MainActor` default isolation (Xcode 26+), Xcode's auto-generated `NSManagedObject` subclasses can conflict with `NSManagedObject`'s `nonisolated` declarations or accidentally inherit `@MainActor`. Prefer **Manual/None** codegen and mark subclasses `nonisolated` so background contexts can instantiate and mutate them cleanly.
- **Choose the simplest concurrency architecture:**
  1. **Default (`CoreDataStore` facade):** `@MainActor` reads on `viewContext`, `performBackgroundTask` / dedicated background context `perform` returning `NSManagedObjectID` or `Sendable` DTOs.
  2. **Custom `SerialExecutor` actor (only when needed):** Use an actor backed by an `NSManagedObjectContext` executor only when a single long-lived private context must expose many stateful async methods without repeating `await context.perform` ([pack/swift-concurrency-2026.md](pack/swift-concurrency-2026.md)).
- **Find:** `extension .*: @unchecked Sendable` on any `NSManagedObject` subclass; `nonisolated(unsafe)` applied to managed object properties or caches shared across threads.
- **Clear:** `nonisolated(unsafe)` scoped to a local closure workaround specifically for Xcode 26 `@preconcurrency` `MainActor` capture bugs when the closure executes strictly on `viewContext` (`@MainActor`).

## Typed `NotificationCenter` messages `[iOS 27+]` (#21)

On **iOS 27 / macOS 27+**, Core Data publishes strongly-typed `NotificationCenter.MainActorMessage` and `NotificationCenter.AsyncMessage` structs — eliminating `userInfo` dictionary casting and Swift 6 `Notification` non-Sendable warnings:

```swift
// Good [iOS 27+]: type-safe, Sendable AsyncMessage for remote store changes
// Store the token in a property: observation ends as soon as it is deallocated
remoteChangeToken = NotificationCenter.default.addObserver(
    of: container.persistentStoreCoordinator,
    for: .remoteChange
) { message in
    // message.storeUUID, message.storeURL, message.historyToken — all strongly typed & Sendable
    Task { await historyProcessor.process(upTo: message.historyToken) }
}
```

Choose the right message isolation:
- **Background / cross-actor safe (`AsyncMessage`):** `NSPersistentStoreCoordinator.RemoteChangeMessage` (`.remoteChange`), `.storesDidChangeAsync`, `NSPersistentCloudKitContainer.EventChangedMessage` (`.eventChanged`), `NSManagedObjectContext.DidSaveObjectIDsAsyncMessage` (`.didSaveObjectIDsAsync`), `.didMergeChangesAsync`, `NSCoreDataCoreSpotlightDelegate.IndexDidUpdateMessage` (`.indexDidUpdate`).
- **`@MainActor` only (`MainActorMessage`):** `NSManagedObjectContext.WillSaveMessage` (`.willSave`), `.didSave`, `.objectsDidChange` (carry `Set<NSManagedObject>` — only observe on `viewContext`!), `.didSaveObjectIDs`, `.didMergeChanges`, `.storesDidChange`.
- **Find:** On iOS 27+ targets, legacy `NotificationCenter.default.addObserver` unpacking `NSInsertedObjectsKey` / `NSPersistentCloudKitContainer.eventNotificationUserInfoKey` with `as?` casts; observing `.didSave` or `.objectsDidChange` on a private-queue context; an observation token kept only in a local variable.
- **Clear:** Targets with deployment target < iOS 27 using `NSNotification.Name.NSPersistentStoreRemoteChange` / `NSManagedObjectContextDidSaveObjectIDs` (still verify `object:` is scoped to the specific coordinator/context and `NSManagedObject`s are never read off-queue!).
