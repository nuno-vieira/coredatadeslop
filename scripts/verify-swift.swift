import Foundation
import CoreData
import SwiftData
import SQLite3

// MARK: - Helpers

nonisolated func makeModel(
    attrs: [String],
    indexed: String? = nil,
    required: Set<String> = [],
    renamed: [String: String] = [:],
    unique: String? = nil,
    hashModifier: String? = nil
) -> NSManagedObjectModel {
    let model = NSManagedObjectModel()
    let entity = NSEntityDescription()
    entity.name = "Article"
    entity.managedObjectClassName = NSStringFromClass(NSManagedObject.self)
    entity.properties = attrs.map { name in
        let attr = NSAttributeDescription()
        attr.name = name
        attr.attributeType = .stringAttributeType
        attr.isOptional = !required.contains(name)
        attr.renamingIdentifier = renamed[name]
        return attr
    }
    if let indexed, let prop = entity.propertiesByName[indexed] {
        let elem = NSFetchIndexElementDescription(property: prop, collationType: .binary)
        entity.indexes = [NSFetchIndexDescription(name: "by_\(indexed)", elements: [elem])]
    }
    if let unique { entity.uniquenessConstraints = [[unique]] }
    entity.versionHashModifier = hashModifier
    model.entities = [entity]
    return model
}

@MainActor
func openStore(
    _ model: NSManagedObjectModel,
    at url: URL,
    options: [String: NSObject] = [:]
) async throws -> NSPersistentContainer {
    let container = NSPersistentContainer(name: "Verify", managedObjectModel: model)
    let description = NSPersistentStoreDescription(url: url)
    description.shouldAddStoreAsynchronously = false
    for (key, value) in options { description.setOption(value, forKey: key) }
    container.persistentStoreDescriptions = [description]
    try await container.loadSingleStore()
    return container
}

func closeStores(of container: NSPersistentContainer) throws {
    for store in container.persistentStoreCoordinator.persistentStores {
        try container.persistentStoreCoordinator.remove(store)
    }
}

/// Seeds one Article under `source`, reopens the store with `destination`, and returns `key`'s migrated value.
@MainActor
func migratedValue(
    from source: NSManagedObjectModel,
    seed: [String: String],
    to destination: NSManagedObjectModel,
    key: String,
    in directory: URL
) async throws -> String? {
    let url = directory.appendingPathComponent("\(UUID().uuidString).sqlite")
    let old = try await openStore(source, at: url)
    let row = NSEntityDescription.insertNewObject(forEntityName: "Article", into: old.viewContext)
    row.setValuesForKeys(seed)
    try old.viewContext.save()
    try closeStores(of: old)

    let new = try await openStore(destination, at: url)
    let value = try new.viewContext.fetch(NSFetchRequest<NSManagedObject>(entityName: "Article")).first?
        .value(forKey: key) as? String
    try closeStores(of: new)
    return value
}

func sqliteHasIndex(named name: String, at url: URL) -> Bool {
    var db: OpaquePointer?
    var statement: OpaquePointer?
    defer { sqlite3_finalize(statement); sqlite3_close(db) }
    guard sqlite3_open_v2(url.path, &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK,
          sqlite3_prepare_v2(db, "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = '\(name)'", -1, &statement, nil) == SQLITE_OK
    else { return false }
    return sqlite3_step(statement) == SQLITE_ROW
}

func assert(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAIL: \(message)\n", stderr)
        exit(1)
    }
}

// MARK: - Compile-Checked Patterns (Swift 6 + default-isolation MainActor safe)

nonisolated final class AppPersistentContainer: NSPersistentContainer, @unchecked Sendable {
    override func newBackgroundContext() -> NSManagedObjectContext {
        let context = super.newBackgroundContext()
        context.name = "AppBackgroundContext"
        context.transactionAuthor = "MainApp.Background"
        context.mergePolicy = NSMergePolicy.mergeByPropertyObjectTrump
        context.automaticallyMergesChangesFromParent = false
        return context
    }
}

extension NSManagedObjectModel {
    nonisolated(unsafe) static let sharedTestModel: NSManagedObjectModel = makeModel(
        attrs: ["title", "searchName"],
        indexed: "searchName"
    )

    // Verify the exact Bundle.main closure pattern from testing-and-diagnostics.md compiles
    nonisolated(unsafe) static let sharedBundleModelCheck: NSManagedObjectModel? = {
        guard let url = Bundle.main.url(forResource: "NonExistent", withExtension: "momd") else {
            return nil
        }
        return NSManagedObjectModel(contentsOf: url)
    }()
}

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

// MARK: - SwiftData @ModelActor Off-Main Verification

@Model
final class VerificationItem {
    var title: String
    init(title: String) { self.title = title }
}

@ModelActor
actor BackgroundImporter {
    func checkOffMain() -> Bool {
        !Thread.isMainThread
    }
}

#if swift(>=6.2)
@concurrent
func runOffMainImportCheck(container: ModelContainer) async -> Bool {
    let importer = BackgroundImporter(modelContainer: container)
    return await importer.checkOffMain()
}
#else
func runOffMainImportCheck(container: ModelContainer) async -> Bool {
    await Task.detached {
        let importer = BackgroundImporter(modelContainer: container)
        return await importer.checkOffMain()
    }.value
}
#endif

nonisolated func checkBackgroundTaskInheritance(container: NSPersistentContainer) async -> (String?, Bool) {
    await container.performBackgroundTask { ctx -> (String?, Bool) in
        (ctx.transactionAuthor, ctx.mergePolicy as AnyObject === NSMergePolicy.mergeByPropertyObjectTrump)
    }
}

// MARK: - Runtime Verification Suite

@main
struct VerifySkillPatterns {
    @MainActor
    static func main() async throws {
        // 1. Staged migration: distinct checksums per stage ([v1->v2], [v3]) + actual v1->v3 migration
        if #available(macOS 14.0, *) {
            let v1 = makeModel(attrs: ["title", "slug"])
            let v2 = makeModel(attrs: ["title", "slug"], required: ["slug"])
            let v3 = makeModel(attrs: ["title", "slug", "summary"], required: ["slug"])

            let migDir = FileManager.default.temporaryDirectory.appendingPathComponent("cdd_mig_\(UUID().uuidString)")
            try FileManager.default.createDirectory(at: migDir, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: migDir) }
            let migURL = migDir.appendingPathComponent("mig.sqlite")

            // Seed v1 store
            let c1 = NSPersistentContainer(name: "MigV1", managedObjectModel: v1)
            let d1 = NSPersistentStoreDescription(url: migURL)
            d1.shouldAddStoreAsynchronously = false
            c1.persistentStoreDescriptions = [d1]
            try await c1.loadSingleStore()
            let row = NSEntityDescription.insertNewObject(forEntityName: "Article", into: c1.viewContext)
            row.setValue("Hello", forKey: "title")
            try c1.viewContext.save()
            for store in c1.persistentStoreCoordinator.persistentStores {
                try c1.persistentStoreCoordinator.remove(store)
            }

            // Migrate v1 -> v2 (custom) -> v3 (lightweight with ONLY [v3.versionChecksum])
            let v1Ref = NSManagedObjectModelReference(model: v1, versionChecksum: v1.versionChecksum)
            let v2Ref = NSManagedObjectModelReference(model: v2, versionChecksum: v2.versionChecksum)
            let stage1 = NSCustomMigrationStage(migratingFrom: v1Ref, to: v2Ref)
            stage1.willMigrateHandler = { migrationManager, _ in
                guard let container = migrationManager.container else { return }
                let context = container.newBackgroundContext()
                try context.performAndWait {
                    let request = NSFetchRequest<NSManagedObject>(entityName: "Article")
                    request.predicate = NSPredicate(format: "slug == nil")
                    for article in try context.fetch(request) {
                        article.setValue((article.value(forKey: "title") as? String ?? "untitled").lowercased(), forKey: "slug")
                    }
                    try context.save()
                }
            }
            let stage2 = NSLightweightMigrationStage([v3.versionChecksum])
            let manager = NSStagedMigrationManager([stage1, stage2])
            assert(manager.stages.count == 2, "Expected 2 migration stages")

            let c3 = NSPersistentContainer(name: "MigV3", managedObjectModel: v3)
            let d3 = NSPersistentStoreDescription(url: migURL)
            d3.shouldAddStoreAsynchronously = false
            d3.shouldMigrateStoreAutomatically = true
            d3.shouldInferMappingModelAutomatically = true
            d3.setOption(manager, forKey: NSPersistentStoreStagedMigrationManagerOptionKey)
            c3.persistentStoreDescriptions = [d3]
            try await c3.loadSingleStore()

            let migrated = try c3.viewContext.fetch(NSFetchRequest<NSManagedObject>(entityName: "Article"))
            assert(migrated.count == 1 && (migrated.first?.value(forKey: "title") as? String) == "Hello",
                   "Staged v1->v3 migration lost data")
            assert((migrated.first?.value(forKey: "slug") as? String) == "hello", "willMigrateHandler did not backfill slug")

            // A failed willMigrateHandler runs again on the next launch; a failed didMigrateHandler never does
            for usesWillMigrate in [true, false] {
                let url = migDir.appendingPathComponent("retry\(usesWillMigrate).sqlite")
                try closeStores(of: try await openStore(v1, at: url))
                var handlerRan = false
                for failing in [true, false] {
                    let stage = NSCustomMigrationStage(migratingFrom: v1Ref, to: v2Ref)
                    let handler: (NSStagedMigrationManager, NSCustomMigrationStage) throws -> Void = { _, _ in
                        if failing { throw CocoaError(.userCancelled) }
                        handlerRan = true
                    }
                    if usesWillMigrate { stage.willMigrateHandler = handler } else { stage.didMigrateHandler = handler }
                    let manager = NSStagedMigrationManager([stage])
                    do {
                        try closeStores(of: try await openStore(v2, at: url, options: [NSPersistentStoreStagedMigrationManagerOptionKey: manager]))
                        assert(!failing, "A throwing migration handler did not fail the load")
                    } catch {
                        assert(failing, "Relaunch after a failed handler did not load: \(error)")
                    }
                }
                assert(handlerRan == usesWillMigrate, "Migration handler retry behavior changed; update rule #8")
            }
        }

        // 2. performBackgroundTask inherits overridden newBackgroundContext()
        let devNullContainer = AppPersistentContainer(name: "DevNullTest", managedObjectModel: .sharedTestModel)
        let devNullDesc = NSPersistentStoreDescription(url: URL(fileURLWithPath: "/dev/null"))
        devNullDesc.type = NSSQLiteStoreType
        devNullDesc.shouldAddStoreAsynchronously = false
        devNullContainer.persistentStoreDescriptions = [devNullDesc]
        try await devNullContainer.loadSingleStore()

        let (author, policyMatches) = await checkBackgroundTaskInheritance(container: devNullContainer)
        assert(author == "MainApp.Background", "performBackgroundTask did not inherit transactionAuthor")
        assert(policyMatches, "performBackgroundTask did not inherit mergePolicy")

        // 3. Temp-file SQLite store supports query generations + BEGINSWITH[n] fetch
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("cdd_verify_\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let fileContainer = AppPersistentContainer(name: "FileTest", managedObjectModel: .sharedTestModel)
        let fileDesc = NSPersistentStoreDescription(url: tempDir.appendingPathComponent("test.sqlite"))
        fileDesc.type = NSSQLiteStoreType
        fileDesc.shouldAddStoreAsynchronously = false
        fileContainer.persistentStoreDescriptions = [fileDesc]
        try await fileContainer.loadSingleStore()

        let ctx = fileContainer.viewContext
        try ctx.setQueryGenerationFrom(.current)
        let obj = NSEntityDescription.insertNewObject(forEntityName: "Article", into: ctx)
        obj.setValue("SwiftData Guide", forKey: "title")
        obj.setValue("swiftdata guide", forKey: "searchName")
        try ctx.save()

        let req = NSFetchRequest<NSManagedObject>(entityName: "Article")
        req.predicate = NSPredicate(format: "searchName BEGINSWITH[n] %@", "swift")
        let matches = try ctx.fetch(req)
        assert(matches.count == 1, "BEGINSWITH[n] should match 1 row")

        // 4. Renaming IDs: every later version keeps the first one, whichever version the user upgrades from
        let color = makeModel(attrs: ["color"])
        let paintColor = makeModel(attrs: ["paintColor"], renamed: ["paintColor": "color"])
        let primaryColor = makeModel(attrs: ["primaryColor"], renamed: ["primaryColor": "color"])
        let fromV1 = try await migratedValue(from: color, seed: ["color": "red"], to: primaryColor, key: "primaryColor", in: tempDir)
        let fromV2 = try await migratedValue(from: paintColor, seed: ["paintColor": "red"], to: primaryColor, key: "primaryColor", in: tempDir)
        assert(fromV1 == "red" && fromV2 == "red", "Chained rename lost data")

        // 5. A new fetch index reaches an existing store only with a new versionHashModifier
        let indexURL = tempDir.appendingPathComponent("index.sqlite")
        try closeStores(of: try await openStore(makeModel(attrs: ["title"]), at: indexURL))
        try closeStores(of: try await openStore(makeModel(attrs: ["title"], indexed: "title"), at: indexURL))
        assert(!sqliteHasIndex(named: "Z_Article_by_title", at: indexURL), "Index now migrates without versionHashModifier; update rule #30")
        try closeStores(of: try await openStore(makeModel(attrs: ["title"], indexed: "title", hashModifier: "by_title"), at: indexURL))
        assert(sqliteHasIndex(named: "Z_Article_by_title", at: indexURL), "versionHashModifier did not add the index")

        // 6. Object-trump upserts reset omitted attributes through save(), but not through NSBatchInsertRequest
        let upsertModel = makeModel(attrs: ["id", "title", "note"], unique: "id")
        for usesBatch in [false, true] {
            let container = try await openStore(upsertModel, at: tempDir.appendingPathComponent("upsert\(usesBatch).sqlite"))
            let stored = NSEntityDescription.insertNewObject(forEntityName: "Article", into: container.viewContext)
            stored.setValuesForKeys(["id": "1", "title": "old", "note": "mine"])
            try container.viewContext.save()
            let context = container.newBackgroundContext()
            context.mergePolicy = NSMergePolicy.mergeByPropertyObjectTrump
            let note = try await context.perform {
                if usesBatch {
                    try context.execute(NSBatchInsertRequest(entityName: "Article", objects: [["id": "1", "title": "new"]]))
                } else {
                    let incoming = NSEntityDescription.insertNewObject(forEntityName: "Article", into: context)
                    incoming.setValuesForKeys(["id": "1", "title": "new"])
                    try context.save()
                }
                context.reset()
                return try context.fetch(NSFetchRequest<NSManagedObject>(entityName: "Article")).first?.value(forKey: "note") as? String
            }
            assert(note == (usesBatch ? "mine" : nil), "Upsert behavior for omitted attributes changed (batch: \(usesBatch)); update rule #4")
        }

        // 7. canonical: search terms must fold without a locale
        let foldingOptions: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        assert("IST".folding(options: foldingOptions, locale: nil) == "ist", "Locale-free folding no longer matches canonical:")
        assert("IST".folding(options: foldingOptions, locale: Locale(identifier: "tr_TR")) != "ist", "Turkish folding now matches canonical:; update rule #30")

        // 8. SwiftData @ModelActor off-main execution via @concurrent / Task.detached
        let sdContainer = try ModelContainer(
            for: VerificationItem.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
        let ranOffMain = await runOffMainImportCheck(container: sdContainer)
        assert(ranOffMain, "BackgroundImporter ran on main thread")

        print("OK: all Swift 6 Core Data & SwiftData compile + runtime checks passed")
    }
}
