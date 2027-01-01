# Testing and Diagnostics Pack

Core Data tests frequently give false confidence because they run against `NSInMemoryStoreType`, instantiate duplicate `NSManagedObjectModel`s, omit `-com.apple.CoreData.ConcurrencyDebug 1`, or never replay migrations over a real prior-version `.sqlite` file.

## Shared `NSManagedObjectModel` Pattern

Loading `.momd` twice in one test process registers two `NSEntityDescription` instances per entity, which logs these errors and crashes code that uses `Article.entity()`:
`Failed to find a unique match for an NSEntityDescription` or `Multiple NSEntityDescriptions claim the NSManagedObject subclass`.

```swift
extension NSManagedObjectModel {
    // Safe as `nonisolated(unsafe)` in Swift 6 because the loaded `.momd` is never mutated
    // after initialization (Core Data freezes it once attached to a coordinator).
    nonisolated(unsafe) static let sharedAppModel: NSManagedObjectModel = {
        guard let url = Bundle(for: AppPersistentContainer.self)
            .url(forResource: "DataModel", withExtension: "momd"),
              let model = NSManagedObjectModel(contentsOf: url) else {
            fatalError("Unable to load DataModel.momd")
        }
        return model
    }()
}
```

Always pass `managedObjectModel: .sharedAppModel` into every test `NSPersistentContainer`.

## SQLite Store Parity in Tests (#11)

| Test store setup | Speed | SQLite constraints, batch ops, history? | Query generations? | Persists across reopen (migrations)? |
| --- | --- | --- | --- | --- |
| `NSSQLiteStoreType` at `/dev/null` | Very fast (RAM-backed SQLite) | **Yes** | **No** — throws uncatchable `NSInternalInconsistencyException` on first save/fetch | No |
| `NSSQLiteStoreType` at unique temp directory URL | Fast | **Yes** | **Yes** | **Yes** (required for migrations, query generations, & multi-coordinator tests) |
| `NSInMemoryStoreType` | Fast | **No** — skips SQLite engine completely | **No** | No |

```swift
// Good: fast isolated SQLite test container (full SQLite semantics, zero disk cleanup)
func makeTestContainer() throws -> NSPersistentContainer {
    let container = AppPersistentContainer(name: "DataModel", managedObjectModel: .sharedAppModel)
    let description = NSPersistentStoreDescription(url: URL(fileURLWithPath: "/dev/null"))
    description.type = NSSQLiteStoreType
    description.shouldAddStoreAsynchronously = false
    description.setOption(true as NSNumber, forKey: NSPersistentHistoryTrackingKey)
    container.persistentStoreDescriptions = [description]

    var loadError: Error?
    container.loadPersistentStores { _, error in loadError = error }
    if let loadError { throw loadError }
    return container
}
```

- **Clean up temp-file stores properly:** When using a temp URL in `FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)`, tear down the container/coordinator (or call `destroyPersistentStore`) and delete the enclosing temp directory in `tearDown` so `-wal` and `-shm` files don't leak.

## Paired Accept / Reject & Migration Upgrade Tests

For every invariant or migration change, write:
1. **Accept + Reject invariant tests** on a SQLite store (e.g. valid entity saves; duplicate unique constraint merges per policy or throws `CocoaError.managedObjectConstraintMerge`; invalid `validateForInsert` rejects and context rolls back cleanly).
2. **Multi-version migration upgrade test** from a real older-version `.sqlite` fixture (or programmatically seeded V(N-1) store on disk):
   - Seed realistic edge-case rows in the old model version (nil optionals, duplicate candidates, relationships, empty strings).
   - Remove/close the old coordinator, open with the new model (+ `NSStagedMigrationManager` if applicable), and assert both row counts and migrated field values.
   - Don't stop at `NSMappingModel.inferredMappingModel(forSourceModel:destinationModel:)`: it succeeds for renames that drop data and for optional → non-optional changes that then fail on a `nil` row.
3. **Concurrency tests:** Run background write + `viewContext` merge tests with `-com.apple.CoreData.ConcurrencyDebug 1` enabled in the test scheme!

## Essential Launch & Scheme Debug Flags

Enable in Xcode Scheme → Run / Test → Arguments Passed On Launch:

| Launch argument | What it catches |
| --- | --- |
| `-com.apple.CoreData.ConcurrencyDebug 1` | **Crashes immediately** on any thread/queue confinement violation (`NSManagedObject` or `NSManagedObjectContext` touched on wrong thread). Always enable in Debug & Test schemes. |
| `-com.apple.CoreData.SQLDebug 1` | Logs every generated SQL statement and execution time (spot N+1 faults and full scans). |
| `-com.apple.CoreData.SQLDebug 4` | Also logs SQLite `EXPLAIN QUERY PLAN` output (verify `.xcdatamodel` fetch indexes actually seek). |
| `-com.apple.CoreData.MigrationDebug 1` | Logs migration stages, checksums, and inferred vs. custom mapping execution. |
| `-com.apple.CoreData.CloudKitDebug 1` | Verbose `NSPersistentCloudKitContainer` setup/import/export traces. |

- **Swift Testing & XCTest note:** Avoid `Thread.sleep` or polling loops when waiting on `NSPersistentStoreRemoteChange` / `NSManagedObjectContextDidSave` — await structured async streams / `NotificationCenter` messages `[iOS 27+]` or `XCTestExpectation`s fulfilled inside the callback.
- **Find:** Test targets missing `-com.apple.CoreData.ConcurrencyDebug 1`; test containers creating new `NSManagedObjectModel` instances per test; `NSInMemoryStoreType` used in batch/constraint/history tests; model version bumps with zero migration upgrade tests.
- **Clear:** Temp-directory SQLite stores torn down in `tearDown` and shared `NSManagedObjectModel.sharedAppModel` fixtures.
