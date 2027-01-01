# SwiftData Extension Pack (iOS 17–27 / Swift 6.2+)

*Verified against Apple's iOS 27.1 SDK (`SwiftData.swiftinterface` and `_SwiftData_CoreData.swiftinterface`).*

SwiftData wraps Core Data's SQLite persistence engine behind Swift macros and `Observation`. It eliminates `.xcdatamodeld` XML boilerplate, but introduces its own concurrency, schema, and migration traps — especially when sharing a SQLite store with Core Data.

## SwiftData API Timeline (iOS 17–27)

| Release | Key SwiftData Additions |
| --- | --- |
| **iOS 17 / macOS 14** | `@Model`, `@Attribute`, `@Relationship`, `@Transient`, `ModelContainer`, `ModelContext`, `@ModelActor`, `@Query`, `VersionedSchema`, `SchemaMigrationPlan` |
| **iOS 18 / macOS 15** | `#Unique`, `#Index`, `HistoryDescriptor`, `ModelContext.fetchHistory` / `deleteHistory`, custom `DataStore` protocol, `DefaultHistoryTransaction` |
| **iOS 26 / macOS 26** | `@Model` class inheritance (deep/shallow queries), `HistoryDescriptor.sortBy`, `FetchDescriptor: Equatable`, variadic `Schema(_ types:...)`, static `NSManagedObjectModel.makeManagedObjectModel(for:mergedWith:)` in `_SwiftData_CoreData` |
| **iOS 27 / macOS 27** | `@Query(sectionBy:)` sectioned queries, `@Attribute(.codable)` for opaque `Codable` types, `ResultsObserver<Element, SectionTitle>` (`@Observable`), `HistoryObserver` (`@Observable`, `Sendable`), enum predicates & compound `Predicate(all:)` / `Predicate(any:)` |

## Model Modeling & Schema Invariants (#1–#6)

- **Declare uniqueness & indexes explicitly `[iOS 18+]`:** Use `#Unique<Article>([\.slug])` (or `@Attribute(.unique)` on iOS 17) and `#Index<Article>([\.channelId, \.createdAt])` instead of scanning in Swift. Remember `#Unique` / `.unique` is **incompatible with CloudKit**!
- **Explicit delete rules & inverses:** Default `@Relationship` delete rule is `.nullify`; always specify `deleteRule:` (`.cascade`, `.nullify`, `.deny`) and `inverse:` explicitly on one side so bidirectional updates and migrations stay predictable.
- **`@Attribute(.codable)` `[iOS 27+]` vs. modeled properties:** Use `@Attribute(.codable)` for opaque third-party `Codable` types you don't query by field. Do **not** dump queryable or filterable columns into `.codable` blobs — properties inside `.codable` cannot participate in SQLite predicates or `#Index`.
- **Large binary data:** Annotate media/attachment `Data` properties with `@Attribute(.externalStorage)` so SQLite pages stay small.
- **Model inheritance `[iOS 26+]`:** Use `@Model` subclassing only for true IS-A hierarchies that benefit from polymorphic queries; avoid deep inheritance trees when composition or an enum discriminator is simpler (inheritance stores subtypes in a shared backing table with nullable columns).

## Concurrency & `@ModelActor` Traps (#17–#20)

`SwiftData.ModelContext` is explicitly **non-`Sendable`** (`@available(*, unavailable, message: "contexts cannot be shared across concurrency contexts")` in SDK headers), and `@Model` instances are never `Sendable`.

### The `@ModelActor` Main-Thread Trap

```swift
// Bad: initializing a @ModelActor on @MainActor pins its DefaultSerialModelExecutor to MainActor!
@MainActor
func startImport(container: ModelContainer) async throws {
    let importer = ArticleImporter(modelContainer: container) // Runs on main thread!
    try await importer.importBatch(items)
}

// Good: create the @ModelActor off the main actor (e.g. inside a nonisolated async factory or detached task)
@ModelActor
actor ArticleImporter {
    func importBatch(_ items: [ArticleDTO]) throws {
        for item in items {
            modelContext.insert(Article(dto: item))
        }
        try modelContext.save()
    }
}

nonisolated func makeBackgroundImporter(container: ModelContainer) async -> ArticleImporter {
    ArticleImporter(modelContainer: container)
}
```

- **Handoff rule:** Never pass `@Model` objects across actors or tasks. Pass `PersistentIdentifier` (which is `Sendable`) or immutable `Sendable` DTO structs, and re-fetch with `modelContext.model(for: id)` (note: `model(for:)` returns a fault; check existence via a `FetchDescriptor` predicate on `#Predicate { $0.persistentModelID == id }` when deletion is possible).
- **Autosave caveat:** `mainContext.autosaveEnabled` defaults to `true`, while background `ModelContext(container)` instances do **not** reliably autosave — always call `try modelContext.save()` explicitly after background writes.

## Queries, Observers, and Persistent History (#26–#30)

- **Always bound fetches:** Set `fetchDescriptor.fetchLimit` (and `propertiesToFetch` / `relationshipKeyPathsForPrefetching`) on `ModelContext.fetch(_:)`, and use `try modelContext.fetchCount(descriptor)` instead of `fetch(descriptor).count`.
- **Sectioned queries & dynamic predicates `[iOS 27+]`:** Use `@Query(sectionBy:)` for grouped SwiftUI lists and `Predicate(all:)` / `Predicate(any:)` for dynamic filter builders instead of fetching all rows and filtering in SwiftUI `body`.
- **Observing outside SwiftUI views `[iOS 27+]`:**
  - Use `ResultsObserver` (`@Observable`) to drive `@Observable` view models or UIKit controllers from live query results (with optional `sectionBy:`).
  - Use `HistoryObserver` (`@Observable`, `Sendable`) + `HistoryDescriptor` (`sortBy` `[iOS 26+]`) to react to remote / extension / background writes instead of polling or re-fetching on timer ticks.

```swift
// Good [iOS 27+]: observe live SwiftData results outside a SwiftUI View
let observer = try ResultsObserver(
    filterBy: #Predicate<Article> { !$0.isArchived },
    sortBy: [SortDescriptor(\.createdAt, order: .reverse)],
    sectionBy: \.categoryName,
    modelContext: container.mainContext
)
```

## Migrations (`SchemaMigrationPlan`) (#7–#8)

- Never mutate a shipped `VersionedSchema` enum in place — add a new `VersionedSchema` (with a bumped `Schema.Version`) and append a `MigrationStage.lightweight(fromVersion:toVersion:)` or `MigrationStage.custom(fromVersion:toVersion:willMigrate:didMigrate:)` to your `SchemaMigrationPlan`.
- Inside `willMigrate` / `didMigrate`, use the *version-specific* nested model types (`SchemaV1.Article`, `SchemaV2.Article`), keep custom logic idempotent, and always save before exiting the stage.

## Core Data ↔ SwiftData Coexistence

When running Core Data and SwiftData side by side on the **same SQLite store**:
- Build the merged model using `_SwiftData_CoreData`'s **static** `NSManagedObjectModel.makeManagedObjectModel(for:mergedWith:)` `[iOS 26+]` (the old instance method was deprecated in iOS 26 and **obsoleted in iOS 27**).
- Keep entity names, attribute names/types, and relationship inverses identical between `.xcdatamodeld` and `@Model` declarations.
- Bridge cross-stack identity with a dedicated domain `UUID` attribute — `NSManagedObjectID` and `PersistentIdentifier` are **not** interchangeable.
- Propagate cross-stack writes via Persistent History Tracking (`NSPersistentHistoryTrackingKey` + `HistoryDescriptor` / `HistoryObserver`).

- **Find:** `@ModelActor` constructed inside a `@MainActor` function; `@Model` objects passed across `Task` / actor boundaries; `fetch(descriptor).count` instead of `fetchCount`; `@Attribute(.unique)` / `#Unique` on CloudKit-synced SwiftData schemas; shipped `VersionedSchema` edited without adding a new schema version; obsolete instance `model.makeManagedObjectModel(for:mergedWith:)`; `@Attribute(.codable)` used on columns filtered in Swift after fetching the whole table.
- **Clear:** `@ModelActor` instantiated off-main, passing `PersistentIdentifier` or `Sendable` DTOs, and `fetchCount` for counts.
