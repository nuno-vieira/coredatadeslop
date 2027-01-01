import Foundation
import CoreData
import SwiftData

// MARK: - Helpers

nonisolated func makeModel(attrs: [String], indexed: String? = nil) -> NSManagedObjectModel {
    let model = NSManagedObjectModel()
    let entity = NSEntityDescription()
    entity.name = "Article"
    entity.managedObjectClassName = NSStringFromClass(NSManagedObject.self)
    entity.properties = attrs.map { name in
        let attr = NSAttributeDescription()
        attr.name = name
        attr.attributeType = .stringAttributeType
        attr.isOptional = true
        return attr
    }
    if let indexed, let prop = entity.propertiesByName[indexed] {
        let elem = NSFetchIndexElementDescription(property: prop, collationType: .binary)
        entity.indexes = [NSFetchIndexDescription(name: "by_\(indexed)", elements: [elem])]
    }
    model.entities = [entity]
    return model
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
            let v1 = makeModel(attrs: ["title"])
            let v2 = makeModel(attrs: ["title", "slug"])
            let v3 = makeModel(attrs: ["title", "slug", "summary"])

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

        // 4. SwiftData @ModelActor off-main execution via @concurrent / Task.detached
        let sdContainer = try ModelContainer(
            for: VerificationItem.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
        let ranOffMain = await runOffMainImportCheck(container: sdContainer)
        assert(ranOffMain, "BackgroundImporter ran on main thread")

        print("OK: all Swift 6 Core Data & SwiftData compile + runtime checks passed")
    }
}
