# Migrations, store lifecycle, and SQLite parity

Schema changes ship to users with years of on-disk `.sqlite` files across multiple past versions. One edited historical model or untested non-lightweight change crashes launch for upgrading users.

## Contents

1. [Immutable model versions and renaming identifiers (#7)](#immutable-model-versions-and-renaming-identifiers-7)
2. [Staged migrations `[iOS 17+]` (#8)](#staged-migrations-ios-17-8)
3. [Deferred lightweight migration `[iOS 14+]` (#9)](#deferred-lightweight-migration-ios-14-9)
4. [Store loading, destruction, recovery & 2026 SDK changes (#10)](#store-loading-destruction-recovery--2026-sdk-changes-10)
5. [Testing against SQLite parity (#11)](#testing-against-sqlite-parity-11)

## Immutable model versions and renaming identifiers (#7)

Core Data hashes entity/attribute/relationship definitions into a version hash. Changing anything in that hash in a previously shipped `.xcdatamodel` breaks migration for every user still on that version (`NSPersistentStoreIncompatibleVersionHashError`, code 134100).

1. **Always add a new `.xcdatamodel` version** (Editor → Add Model Version) and update `.xccurrentversion`.
2. **Keep every historical `.xcdatamodel`** in the `.xcdatamodeld` bundle so users jumping from V1 → V5 can migrate cleanly.
3. **Set `renamingIdentifier` to the name it first shipped with** whenever renaming an entity, attribute, or relationship (Xcode's **Renaming ID** field, saved as `elementID` in `contents` XML). Without it, lightweight migration emits `DROP` + `ADD` and silently wipes existing user data.
   - **Never change or remove it later:** Core Data matches identifier to identifier, and an unset identifier is the property's own name. Chain renames as `V1: color` → `V2: paintColor [renamingID=color]` → `V3: primaryColor [renamingID=color]`. With `paintColor` (or nothing) in V3, the store still loads and the column is silently empty, for V1 and V2 users alike. For an entity, dropping the identifier can also make the store fail to load (134110).
4. **Verify lightweight compatibility before shipping:**

```swift
// Throws if the models can't be mapped. Succeeding is NOT proof: it also succeeds for a rename with no
// identifier (data dropped) and for optional → non-optional with no default (store load then fails with 134110).
// Always migrate a seeded old store too and assert on its values.
let mapping = try NSMappingModel.inferredMappingModel(
    forSourceModel: sourceModel,
    destinationModel: destinationModel
)
```

- **Lightweight-supported changes:** Add/remove/rename entity, attribute, or relationship; optional → non-optional *with a default value*; non-optional → optional; change a relationship from to-one to to-many, or its ordering; widen a numeric type (narrowing one also migrates, but corrupts values: `Int64` 70000 becomes `Int16` 4464); add/move attributes along an existing entity hierarchy; add/remove composite attributes. Fetch indexes, default values, validation rules, delete rules, and class names are **not** in the version hash: changing only those triggers no migration, so a new index never reaches existing stores until you also set the entity's `versionHashModifier`.
- **Not lightweight:** To-many → to-one; optional → non-optional without a static default (needs backfill); splitting/denormalizing data across entities; changing an attribute to or from `String`; deduplicating rows before adding a new unique constraint; merging unrelated entity hierarchies.
- **Find:** `git diff` editing an already-shipped `.xcdatamodel/contents` instead of adding a new version; deleted `.xcdatamodel` folders; removed attribute + newly added similar attribute in a new model version without `elementID=`; an `elementID` that changed or disappeared between versions; a new `<fetchIndex>` on a shipped entity with no `versionHashModifier=` change.
- **Clear:** Default value, validation, delete rule, and class name edits that leave every entity's version hash unchanged; editing an unreleased `.xcdatamodel` added on the same feature branch that has never shipped to TestFlight/production.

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

// `willMigrateHandler` still sees the V1 schema, so `slug` must already be an optional attribute in V1 and
// become non-optional in V2. If V1 doesn't have it, add it as optional in an extra version first and backfill here.
// Never backfill in `didMigrateHandler`: if it throws or the app is killed there, it never runs again.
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

// Don't repeat v2Model.versionChecksum in a lightweight stage after a custom stage already ends on it,
// or NSStagedMigrationManager throws NSInvalidArgumentException ("Duplicate version checksums across stages detected.")!
let lightweightTail = NSLightweightMigrationStage([v3Model.versionChecksum])
let migrationManager = NSStagedMigrationManager([backfillStage, lightweightTail])

description.setOption(
    migrationManager,
    forKey: NSPersistentStoreStagedMigrationManagerOptionKey
)
```

Critical staged-migration rules:

- **One distinct model version per stage boundary:** Every stage transitions between distinct `.xcdatamodel` versions with unique `versionChecksum`s. Consecutive custom stages do share their boundary (V1 → V2, then V2 → V3).
- **List every shipped version:** With a staged manager set, a store whose version is in no stage fails to load (134504), even when inferred migration could have handled it. Put each lightweight version in an `NSLightweightMigrationStage`.
- **Never reference current `NSManagedObject` Swift subclasses inside `willMigrateHandler` / `didMigrateHandler`:** Those classes reflect the *latest* schema, not the intermediate V1/V2 schema. Use `NSFetchRequest<NSManagedObject>(entityName:)` and `value(forKey:)` / `setValue(_:forKey:)`.
- **Make custom handlers restartable/idempotent:** If the app is killed inside `willMigrateHandler`, the store is still on the old version and the stage runs again, so filter only unmigrated rows and save in bounded batches. By `didMigrateHandler` the store is already on the new version: an interruption there loads cleanly next time and leaves the remaining rows unfilled for good.
- **Pinning checksums:** Read `model.versionChecksum` `[iOS 17+]` or the `version checksum:` line from Xcode's `.xcdatamodeld` build log. Also see `NSPersistentStoreModelVersionChecksumKey` `[iOS 18+]` in store metadata.
- **Find:** `NSCustomMigrationStage` referencing typed Swift `NSManagedObject` subclasses (e.g. `Article.fetchRequest()`), non-idempotent inserts inside `willMigrateHandler`, backfills inside `didMigrateHandler`, or manual `NSMigrationManager` code written on an iOS 17+ target where staged migration fits cleanly.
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
