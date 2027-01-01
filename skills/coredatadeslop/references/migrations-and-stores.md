# Migrations, store lifecycle, and SQLite parity

Schema changes ship to users with years of on-disk `.sqlite` files across multiple past versions. One edited historical model or untested non-lightweight change crashes launch for upgrading users.

## Contents

1. [Immutable model versions and renaming identifiers (#7)](#immutable-model-versions-and-renaming-identifiers-7)
2. [Staged migrations `[iOS 17+]` (#8)](#staged-migrations-ios-17-8)
3. [Deferred lightweight migration `[iOS 14+]` (#9)](#deferred-lightweight-migration-ios-14-9)
4. [Store loading, destruction, recovery & 2026 SDK changes (#10)](#store-loading-destruction-recovery--2026-sdk-changes-10)
5. [Testing against SQLite parity (#11)](#testing-against-sqlite-parity-11)

## Immutable model versions and renaming identifiers (#7)

Core Data hashes entity/attribute/relationship definitions into a version hash. Editing a previously shipped `.xcdatamodel` breaks migration for every user still on that version (`NSPersistentStoreIncompatibleVersionHashError`, code 134100).

1. **Always add a new `.xcdatamodel` version** (Editor → Add Model Version) and update `.xccurrentversion`.
2. **Keep every historical `.xcdatamodel`** in the `.xcdatamodeld` bundle so users jumping from V1 → V5 can migrate cleanly.
3. **Set `renamingIdentifier` to the previous name** whenever renaming an entity, attribute, or relationship. Without it, lightweight migration emits `DROP` + `ADD` and silently wipes existing user data.
   - Chained renames work automatically (`V1: color` → `V2: paintColor [renamingID=color]` → `V3: primaryColor [renamingID=paintColor]`).
4. **Verify lightweight compatibility before shipping:**

```swift
// Fails fast in unit tests if a change silently exceeds lightweight migration
let mapping = try NSMappingModel.inferredMappingModel(
    forSourceModel: sourceModel,
    destinationModel: destinationModel
)
```

- **Lightweight-supported changes:** Add/remove/rename entity, attribute, or relationship; optional → non-optional *with a default value*; non-optional → optional; change relationship cardinality (to-one ↔ to-many) or ordering; add/move attributes along an existing entity hierarchy; add/remove indexes or composite attributes.
- **Not lightweight:** Optional → non-optional without a static default (needs backfill); splitting/denormalizing data across entities; changing attribute data types losslessly (e.g. `String` → `Int64`); deduplicating rows before adding a new unique constraint; merging unrelated entity hierarchies.
- **Find:** `git diff` editing an already-shipped `.xcdatamodel/contents` instead of adding a new version; deleted `.xcdatamodel` folders; removed attribute + newly added similar attribute in a new model version without `renamingIdentifier=`.
- **Clear:** Editing an unreleased `.xcdatamodel` added on the same feature branch that has never shipped to TestFlight/production.

## Staged migrations `[iOS 17+]` (#8)

For any change that exceeds lightweight migration on iOS 17+ / macOS 14+, use `NSStagedMigrationManager` instead of fragile monolithic `NSMappingModel` / `NSEntityMigrationPolicy` passes.

```swift
let v1Ref = NSManagedObjectModelReference(
    model: v1Model,
    versionChecksum: v1Model.versionChecksum // or pinned compile-time checksum string
)
let v2Ref = NSManagedObjectModelReference(
    model: v2Model,
    versionChecksum: v2Model.versionChecksum
)

let backfillStage = NSCustomMigrationStage(migratingFrom: v1Ref, to: v2Ref)
backfillStage.willMigrateHandler = { migrationManager, _ in
    guard let container = migrationManager.container else { return }
    let context = container.newBackgroundContext()
    try context.performAndWait {
        // Use generic NSManagedObject + KVC — never generated Swift subclasses from the latest model!
        let request = NSFetchRequest<NSManagedObject>(entityName: "Article")
        request.predicate = NSPredicate(format: "slug == nil")
        request.fetchBatchSize = 200
        for article in try context.fetch(request) {
            let title = article.value(forKey: "title") as? String ?? "untitled"
            article.setValue(title.lowercased(), forKey: "slug")
        }
        try context.save()
    }
}

// Each model checksum may appear in ONLY ONE stage — do NOT repeat v2Model.versionChecksum here,
// or NSStagedMigrationManager throws NSInvalidArgumentException ("Duplicate version checksums across stages detected.")!
let lightweightTail = NSLightweightMigrationStage([v3Model.versionChecksum])
let migrationManager = NSStagedMigrationManager([backfillStage, lightweightTail])

description.setOption(
    migrationManager,
    forKey: NSPersistentStoreStagedMigrationManagerOptionKey
)
```

Critical staged-migration rules:

- **One distinct model version per stage boundary:** Every stage transitions between distinct `.xcdatamodel` versions with unique `versionChecksum`s.
- **Never reference current `NSManagedObject` Swift subclasses inside `willMigrateHandler` / `didMigrateHandler`:** Those classes reflect the *latest* schema, not the intermediate V1/V2 schema. Use `NSFetchRequest<NSManagedObject>(entityName:)` and `value(forKey:)` / `setValue(_:forKey:)`.
- **Make custom handlers restartable/idempotent:** If the OS terminates the app mid-migration, Core Data restarts the stage; filter only unmigrated rows and save in bounded batches.
- **Pinning checksums:** Read `model.versionChecksum` `[iOS 17+]` or the `version checksum:` line from Xcode's `.xcdatamodeld` build log. Also see `NSPersistentStoreModelVersionChecksumKey` `[iOS 18+]` in store metadata.
- **Find:** `NSCustomMigrationStage` referencing typed Swift `NSManagedObject` subclasses (e.g. `Article.fetchRequest()`), non-idempotent inserts inside `willMigrateHandler`/`didMigrateHandler`, or manual `NSMigrationManager` code written on an iOS 17+ target where staged migration fits cleanly.
- **Clear:** Projects supporting iOS < 17 that must use `NSMappingModel` / `NSEntityMigrationPolicy` (still verify idempotency and multi-version fixture tests).

## Deferred lightweight migration `[iOS 14+]` (#9)

Dropping columns/relationships, changing relationship ordering, or rebuilding indexes on large SQLite stores can trigger expensive table rebuilds that risk watchdog kills (`0x8badf00d`) at app launch.

```swift
// 1. Enable deferred cleanup on store description before loadPersistentStores
description.setOption(
    true as NSNumber,
    forKey: NSPersistentStoreDeferredLightweightMigrationOptionKey
)

// 2. Check store metadata for pending cleanup without guessing
let metadata = try NSPersistentStoreCoordinator.metadataForPersistentStore(
    type: .sqlite,
    at: storeURL
)
let hasDeferredWork = (metadata[NSPersistentStoreDeferredLightweightMigrationOptionKey] as? Bool) == true

// 3. Finish cleanup in a BGProcessingTask (or table-by-table with finishDeferredLightweightMigrationTask())
try container.persistentStoreCoordinator.finishDeferredLightweightMigration()
```

- Use `finishDeferredLightweightMigrationTask()` when you want incremental single-table progress with `BGProcessingTask` expiration handlers instead of one long `finishDeferredLightweightMigration()` call.
- **Find:** `NSPersistentStoreDeferredLightweightMigrationOptionKey` set to `true` with no corresponding call to `finishDeferredLightweightMigration()` or `finishDeferredLightweightMigrationTask()` anywhere in the app (leaves dead columns/tables indefinitely).
- **Clear:** Small stores where lightweight migration runs in milliseconds without enabling deferred migration.

## Store loading, destruction, recovery & 2026 SDK changes (#10)

### Never `fatalError` blindly on `loadPersistentStores`

Production store loads fail for real environmental reasons:
- **Disk full** (`NSFileWriteOutOfSpaceError` / SQLite `SQLITE_FULL`)
- **Data Protection locked** when launched in background before first unlock (`NSPersistentStoreFileProtectionKey` too strict)
- **Corrupted or incompatible store** (only destroy & rebuild for *regenerable caches*, never for irreplaceable user data without backup/export or user consent)

### Never unlink `.sqlite` with `FileManager`

SQLite WAL stores consist of `.sqlite`, `.sqlite-wal`, and `.sqlite-shm` files with active file locks. Deleting them with `FileManager.default.removeItem` while another thread or extension holds the store corrupts open file descriptors. Always use:

```swift
// Safe store truncation/replacement (iOS 15+ typed StoreType)
try coordinator.destroyPersistentStore(at: storeURL, type: .sqlite, options: storeOptions)
try coordinator.replacePersistentStore(
    at: destURL,
    destinationOptions: destOptions,
    withPersistentStoreFrom: sourceURL,
    sourceOptions: sourceOptions,
    type: .sqlite
)
```

### Inspecting a store's cached model without warming the stack `[iOS 26.4+]`

On iOS 26.4 / macOS 26.4+, read the `NSManagedObjectModel` cached inside an existing persistent store without initializing a full stack:

```swift
if #available(iOS 26.4, macOS 26.4, *) {
    let cachedModel = try NSPersistentStoreCoordinator.cachedModelForPersistentStore(
        at: storeURL,
        options: storeOptions
    )
    // Compare cachedModel.versionChecksum against bundled models for diagnostics or staged recovery
}
```

### Hard-removed Ubiquitous iCloud keys `[iOS 26+]`

iOS 26 / macOS 26 SDK **removed** the long-deprecated ubiquitous store option keys (build errors under Xcode 26+, runtime warnings on older SDKs):
- `NSPersistentStoreUbiquitousContentNameKey`
- `NSPersistentStoreUbiquitousContentURLKey`
- `NSPersistentStoreUbiquitousPeerTokenOption`
- `NSPersistentStoreRemoveUbiquitousMetadataOption`
- `NSPersistentStoreUbiquitousContainerIdentifierKey`
- `NSPersistentStoreRebuildFromUbiquitousContentOption`

Remove these keys from store options and migrate syncing to `NSPersistentCloudKitContainer` (or SwiftData).

- **Find:** `fatalError` inside `loadPersistentStores` in production targets; `FileManager.default.removeItem` targeting `.sqlite` / `-wal` / `-shm`; any `NSPersistentStoreUbiquitous*` / `NSPersistentStoreRemoveUbiquitous*` / `NSPersistentStoreRebuildFromUbiquitous*` references.
- **Clear:** `FileManager.default.removeItem` on a freshly closed temporary test directory after all coordinators/containers have been torn down.

## Testing against SQLite parity (#11)

`NSInMemoryStoreType` uses a completely different backing engine from `NSSQLiteStoreType`. Tests backed by `NSInMemoryStoreType` pass while production fails on:
- `NSBatchInsertRequest`, `NSBatchUpdateRequest`, `NSBatchDeleteRequest` (unsupported in `NSInMemoryStoreType`)
- Persistent history tracking (`NSPersistentHistoryTrackingKey`)
- Query generations (`setQueryGenerationFrom`)
- SQLite unique-constraint upserts, derived attributes, and SQLite predicate translation

Use SQLite at `/dev/null` for fast isolated unit tests, and a unique temp file URL in `FileManager.default.temporaryDirectory` when testing query generations, migrations, reopen persistence, or multi-coordinator history tracking. Always share one `NSManagedObjectModel.sharedAppModel` instance across test runs ([pack/testing-and-diagnostics.md](pack/testing-and-diagnostics.md)).

- **Find:** `NSInMemoryStoreType` or `NSPersistentStore.StoreType.inMemory` in test suites that test constraints, batch ops, history tracking, or complex predicates; `NSPersistentContainer(name:)` in tests creating a fresh `NSManagedObjectModel` per test method.
- **Clear:** `NSInMemoryStoreType` used strictly for pure SwiftUI previews or tiny isolated object-graph tests that explicitly document non-SQLite scope.
