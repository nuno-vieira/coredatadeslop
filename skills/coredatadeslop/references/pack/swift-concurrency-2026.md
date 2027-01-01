# Swift Concurrency & 2024–2026 Core Data APIs (iOS 17–27 / Swift 6.2+)

*Verified against Apple's iOS 27.1 SDK (`CoreData.swiftinterface`, `CoreData.framework/Headers`, and `_SwiftData_CoreData.swiftinterface`).*

## Modern Core Data API Matrix (iOS 15–27)

| Release | Year | API / Change | Why it matters |
| --- | --- | --- | --- |
| **iOS 15 / macOS 12** | 2021 | `context.perform(schedule:_:) async rethrows`, `context.performAndWait<T>`, `container.performBackgroundTask<T> async`, `NSPersistentStore.StoreType`, `NSManagedObjectContext.ConcurrencyType`, typed `CocoaError` Core Data codes | Replaces legacy completion/ObjC string constants; `.immediate` vs `.enqueued` scheduling |
| **iOS 17 / macOS 14** | 2023 | `NSStagedMigrationManager`, `NSLightweightMigrationStage`, `NSCustomMigrationStage`, `NSManagedObjectModelReference`, `NSManagedObjectModel.versionChecksum`, `NSCompositeAttributeDescription` (`.composite`) | Clean multi-step non-lightweight migrations & embedded value composites |
| **iOS 18 / macOS 15** | 2024 | `NSPersistentStoreCoordinator.managedObjectID(for: String)`, `NSPersistentStoreModelVersionChecksumKey`, nonisolated `NSManagedObject.subscript(key:)` | Direct string-to-`NSManagedObjectID` lookup & checksum inspection in store metadata |
| **iOS 26 / macOS 26** | 2025 | `NSManagedObjectContext` → `NS_SWIFT_NONISOLATED NS_SWIFT_SENDABLE`; `NSManagedObject` → `NS_SWIFT_NONISOLATED NS_SWIFT_NONSENDABLE`; `perform`/`performAndWait` require `@Sendable` closures; hard removal of `NSPersistentStoreUbiquitous*` keys; static `NSManagedObjectModel.makeManagedObjectModel(for:mergedWith:)` in `_SwiftData_CoreData` | Fixes Swift 6.2 `defaultIsolation(MainActor)` conflicts, enforces compile-time `Sendable` checks on `perform` closures, and introduces a subtle direct-call trap on `Sendable` contexts |
| **iOS 26.4 / macOS 26.4** | 2026 | `NSPersistentStoreCoordinator.cachedModelForPersistentStore(at:options:)` | Reads the cached `NSManagedObjectModel` stored inside an existing SQLite store without warming up a Core Data stack |
| **iOS 27 / macOS 27** | 2026 | Complete typed `NotificationCenter.MainActorMessage` & `AsyncMessage` suite across `NSManagedObjectContext`, `NSPersistentStoreCoordinator`, `NSPersistentCloudKitContainer`, and `NSCoreDataCoreSpotlightDelegate`; instance `NSManagedObjectModel.makeManagedObjectModel` obsoleted | Strongly-typed, `Sendable`, actor-isolated Core Data notifications with zero `userInfo` dictionary casts |

## iOS 26 SDK `Sendable` Annotations & Audit Implications (#17, #20)

In Xcode 26+ SDK headers:

- **`Sendable` types:** `NSPersistentContainer`, `NSPersistentCloudKitContainer`, `NSPersistentStoreCoordinator`, `NSManagedObjectContext`, `NSManagedObjectID`, `NSPersistentHistoryToken`, `NSPersistentCloudKitContainer.Event`.
- **Explicitly non-`Sendable`:** `NSManagedObject` (`NS_SWIFT_NONISOLATED NS_SWIFT_NONSENDABLE`).
- **Closure requirements:** `NSManagedObjectContext.perform`, `performAndWait`, `NSPersistentStoreCoordinator.perform`, and `performAndWait` take `@Sendable` closures. The async `NSPersistentContainer.performBackgroundTask` doesn't, so from `@MainActor` code write `{ @Sendable context in ... }`. None of them constrain the return type: returning an `NSManagedObject` compiles without a warning.

### Auditing `NSManagedObjectContext` under Swift 6.2+

Because `NSManagedObjectContext` is `NS_SWIFT_NONISOLATED NS_SWIFT_SENDABLE`, the compiler allows passing a context into any actor or `Task` and calling `nonisolated` methods (`fetch`, `count`, `save`, `insert`, `delete`) directly. **Those direct calls are still runtime confinement violations unless executing on the context's own queue!**

Audit checklist for Swift 6.2+ codebases:
1. Verify every call on a private-queue context runs inside `context.perform`, `context.performAndWait`, `container.performBackgroundTask`, or an actor whose custom `SerialExecutor` dispatches onto that context's `perform`.
2. Verify every direct call on `viewContext` runs strictly on `@MainActor`.
3. Under `defaultIsolation(MainActor)`, prefer Manual/None codegen with `nonisolated final class MyEntity: NSManagedObject` so background contexts can construct and mutate entities cleanly without MainActor isolation conflicts.
4. Never conform `NSManagedObject` subclasses to `@unchecked Sendable`.

## Recommended Architecture: Simple Facade vs. Custom Executor

### Option 1: Simple `CoreDataStore` Facade (Recommended Default)

```swift
final class CoreDataStore: Sendable {
    let container: NSPersistentContainer

    init(container: NSPersistentContainer) {
        self.container = container
    }

    @MainActor
    func readViewContext<T>(_ block: (NSManagedObjectContext) throws -> T) rethrows -> T {
        try block(container.viewContext)
    }

    // `block` runs before the save: call `obtainPermanentIDs(for:)` in it before returning an inserted object's `objectID`
    func performWrite<T: Sendable>(
        _ block: @escaping @Sendable (NSManagedObjectContext) throws -> T
    ) async throws -> T {
        let context = container.newBackgroundContext()
        return try await context.perform {
            let value = try block(context)
            try context.saveIfNeeded()
            return value
        }
    }
}
```

### Option 2: `Sendable` DTO / DAO Boundary

Materialize immutable value types *inside* `context.perform` when UI, Swift Concurrency actors, or domain layers shouldn't hold live `NSManagedObject` instances:

```swift
struct ArticleSnapshot: Sendable, Identifiable, Hashable {
    let id: NSManagedObjectID
    let title: String
    let publishedAt: Date

    init(managedObject: Article) {
        self.id = managedObject.objectID
        self.title = managedObject.title ?? ""
        self.publishedAt = managedObject.publishedAt ?? .distantPast
    }
}
```

### Option 3: Custom `SerialExecutor` Actor (Advanced — Use Only When Needed)

Use only when a single long-lived private context must expose a rich async actor interface without repeating `await context.perform` in every method:

```swift
final class ManagedObjectContextExecutor: SerialExecutor, Sendable {
    private let context: NSManagedObjectContext

    init(context: NSManagedObjectContext) {
        self.context = context
    }

    func enqueue(_ job: consuming ExecutorJob) {
        let unownedJob = UnownedJob(job)
        let executor = asUnownedSerialExecutor()
        context.perform {
            unownedJob.runSynchronously(on: executor)
        }
    }

    func asUnownedSerialExecutor() -> UnownedSerialExecutor {
        UnownedSerialExecutor(ordinary: self)
    }
}

actor BackgroundPersistenceActor {
    private let context: NSManagedObjectContext
    nonisolated let executor: ManagedObjectContextExecutor

    nonisolated var unownedExecutor: UnownedSerialExecutor {
        executor.asUnownedSerialExecutor()
    }

    init(container: NSPersistentContainer) {
        let context = container.newBackgroundContext()
        self.context = context
        self.executor = ManagedObjectContextExecutor(context: context)
    }

    func markAllRead() throws -> Int {
        // Safely executing on context's private queue!
        let request = Article.fetchRequest()
        request.predicate = NSPredicate(format: "isRead == NO")
        let articles = try context.fetch(request)
        articles.forEach { $0.isRead = true }
        try context.saveIfNeeded()
        return articles.count
    }
}
```

- **Audit traps for custom executors:** Never expose `context` outside the actor, never return `NSManagedObject`s from actor methods (return `NSManagedObjectID` or `Sendable` DTOs), and call `context.reset()` periodically if the actor processes large imports.

## iOS 27 Typed `NotificationCenter` Messages (#21)

Available on `iOS 27.0, macOS 27.0, tvOS 27.0, watchOS 27.0, visionOS 27.0`:

### `AsyncMessage` (Safe for background/actor observation)

| Type | MessageIdentifier | Strongly-typed payload |
| --- | --- | --- |
| `NSPersistentStoreCoordinator.RemoteChangeMessage` | `.remoteChange` | `persistentStoreCoordinator`, `storeUUID`, `storeURL`, `historyToken` |
| `NSPersistentStoreCoordinator.StoresDidChangeAsyncMessage` | `.storesDidChangeAsync` | `persistentStoreCoordinator`, `addedStores`, `removedStores`, `uuidChangedStores` |
| `NSPersistentCloudKitContainer.EventChangedMessage` | `.eventChanged` | `event: NSPersistentCloudKitContainer.Event` |
| `NSManagedObjectContext.DidSaveObjectIDsAsyncMessage` | `.didSaveObjectIDsAsync` | `context`, `insertedIDs`, `updatedIDs`, `deletedIDs`, `refreshedIDs`, `invalidatedIDs`, `queryGeneration`, `historyToken` |
| `NSManagedObjectContext.DidMergeChangesAsyncMessage` | `.didMergeChangesAsync` | `context`, `insertedIDs`, `updatedIDs`, `deletedIDs`, `refreshedIDs`, `invalidatedIDs`, `queryGeneration`, `historyToken` |
| `NSCoreDataCoreSpotlightDelegate.IndexDidUpdateMessage` | `.indexDidUpdate` | `storeUUID`, `historyToken` |

### `MainActorMessage` (`@MainActor` only — for `viewContext` / UI)

| Type | MessageIdentifier | Strongly-typed payload |
| --- | --- | --- |
| `NSManagedObjectContext.WillSaveMessage` | `.willSave` | `context` |
| `NSManagedObjectContext.DidSaveMessage` | `.didSave` | `context`, `inserted`, `updated`, `deleted`, `queryGeneration`, `historyToken` |
| `NSManagedObjectContext.ObjectsDidChangeMessage` | `.objectsDidChange` | `context`, `inserted`, `updated`, `deleted`, `refreshed`, `invalidated`, `invalidatedAll` |
| `NSManagedObjectContext.DidSaveObjectIDsMessage` | `.didSaveObjectIDs` | `context`, `*IDs` sets, `queryGeneration`, `historyToken` |
| `NSManagedObjectContext.DidMergeChangesMessage` | `.didMergeChanges` | `context`, `*IDs` sets, `queryGeneration`, `historyToken` |
| `NSPersistentStoreCoordinator.StoresDidChangeMessage` | `.storesDidChange` | `persistentStoreCoordinator`, `addedStores`, `removedStores`, `uuidChangedStores` |

## SwiftData Coexistence (`_SwiftData_CoreData`)

When incrementally migrating a Core Data app to SwiftData while sharing one SQLite store:

- Both stacks must point to the **exact same store URL** and matching schema (entity names, attribute types, relationship inverses).
- On **iOS 26 / macOS 26+**, use the **static** `NSManagedObjectModel.makeManagedObjectModel` methods from `_SwiftData_CoreData` (imported automatically when importing both `CoreData` and `SwiftData`):
  - `NSManagedObjectModel.makeManagedObjectModel(for: schema, mergedWith: existingModel)` `[iOS 26+]`
  - `NSManagedObjectModel.makeManagedObjectModel(for: ModelA.self, ModelB.self, mergedWith: existingModel)` `[iOS 26+]`
  - `NSManagedObjectModel.makeManagedObjectModel(for: [ModelA.self], mergedWith: existingModel)` `[iOS 17+]`
- **Breaking change in iOS 27:** The legacy *instance* method `existingModel.makeManagedObjectModel(for:mergedWith:)` was deprecated in iOS 26 and **obsoleted in iOS 27** — switch to the static factory.
- Note that `NSManagedObjectID` and SwiftData `PersistentIdentifier` are **not** directly interoperable; bridge cross-stack identity using a stable domain UUID attribute (and sync changes via Persistent History Tracking).
