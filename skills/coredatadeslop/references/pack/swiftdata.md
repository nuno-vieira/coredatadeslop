# SwiftData Extension Pack (iOS 17–27 / Swift 6.2+)

*Verified against Apple's iOS 27.1 SDK (`SwiftData.swiftinterface` and `_SwiftData_CoreData.swiftinterface`), Apple's Xcode `SwiftData-Class-Inheritance` guidance, and SwiftData production failure modes.*

SwiftData wraps Core Data's SQLite persistence engine behind Swift macros and `Observation`. It eliminates `.xcdatamodeld` XML boilerplate, but introduces its own concurrency, predicate, macro, CloudKit, and migration traps — especially when sharing a SQLite store with Core Data.

## SwiftData API Timeline (iOS 17–27)

| Release | Key SwiftData Additions |
| --- | --- |
| **iOS 17 / macOS 14** | `@Model`, `@Attribute`, `@Relationship`, `@Transient`, `ModelContainer`, `ModelContext`, `@ModelActor`, `@Query`, `VersionedSchema`, `SchemaMigrationPlan` |
| **iOS 18 / macOS 15** | `#Unique`, `#Index`, `HistoryDescriptor`, `ModelContext.fetchHistory` / `deleteHistory`, custom `DataStore` protocol, `DefaultHistoryTransaction` |
| **iOS 26 / macOS 26** | `@Model` class inheritance (deep/shallow queries), `HistoryDescriptor.sortBy`, `FetchDescriptor: Equatable`, variadic `Schema(_ types:...)`, static `NSManagedObjectModel.makeManagedObjectModel(for:mergedWith:)` in `_SwiftData_CoreData` |
| **iOS 27 / macOS 27** | `@Query(sectionBy:)` sectioned queries, `@Attribute(.codable)` for opaque `Codable` types, `ResultsObserver<Element, SectionTitle>` (`@Observable`), `HistoryObserver` (`@Observable`, `Sendable`), enum predicates & compound `Predicate(all:)` / `Predicate(any:)` |

## Model Modeling, Macros & Schema Invariants (#1–#6)

- **Uniqueness & indexes `[iOS 18+]`:** Use `#Unique<Article>([\.slug])` (or `@Attribute(.unique)` on iOS 17) and `#Index<Article>([\.channelId, \.createdAt])` instead of scanning in Swift.
  - Only **one** `#Unique` macro is allowed per `@Model` class — pass multiple constraints as separate key-path arrays in a single declaration: `#Unique<User>([\.email], [\.username])`.
  - `#Index` adds write overhead; index hot filter/sort/compound columns, not write-heavy append-only logs.
- **Relationships & inverses:** Default `@Relationship` delete rule is `.nullify` (which makes `save()` throw if the inverse is non-optional). Always specify `deleteRule:` and `inverse:` explicitly on **one side only** — placing `@Relationship(inverse:)` on both sides creates a circular macro reference, while omitting `inverse:` frequently causes SwiftData to infer the wrong relationship.
- **`@Model` macro property landmines:**
  - Never name a stored property `description` on a `@Model` class (explicitly disallowed).
  - Never attach `willSet` / `didSet` property observers to `@Model` stored properties — the macro synthesizes accessors and silently ignores observers.
  - `@Transient` properties are not persisted, **must** have a default value, and reset to that default on every fetch. Prefer a computed property unless caching an expensive derived value.
  - `Codable` enums **with associated values** are supported on `@Model` properties (do not unnecessarily split them into string discriminators unless you need SQLite predicate filtering on pre-iOS 27 targets).
- **`@Attribute` options:**
  - `@Attribute(.externalStorage)` applies only to `Data` properties and is a **hint** (not a guarantee) — SQLite still chooses inline vs. external storage by size threshold.
  - `@Attribute(.preserveValueOnDeletion)` retains specified key properties on delete tombstones so `HistoryDescriptor` sync/audit consumers can identify what was deleted.
  - `@Attribute(.codable)` `[iOS 27+]` is for opaque third-party `Codable` types you do not query by field. Do **not** dump filterable/sortable columns into `.codable` blobs — a `#Predicate` on one matches nothing, with no error.

## `#Predicate` Traps & Runtime Crashes (#30)

SwiftData `#Predicate` supports only a subset of Swift. Several expressions **compile cleanly and crash or throw at runtime**:

```swift
// BAD: compiles cleanly, fails at runtime!
#Predicate<Movie> { $0.cast.isEmpty == false }
#Predicate<Movie> { $0.name.contains(/Titanic/) }        // regex literals throw
#Predicate<Movie> { $0.computedDisplayTitle == "Dune" }  // computed / @Transient properties crash

// GOOD: supported SQLite-translatable predicates
#Predicate<Movie> { !$0.cast.isEmpty }
#Predicate<Movie> { $0.name.localizedStandardContains("titanic") }
#Predicate<Website> { $0.urlString.starts(with: "https://apple.com") }
```

- **String matching:** Use `localizedStandardContains(_:)` for case/diacritic-insensitive search (never `lowercased().contains(...)`) and `starts(with:)` instead of `hasPrefix(_:)`.
- **Unsupported operations (won't compile or fail translation):** `String.hasPrefix`, `String.hasSuffix`, `String.lowercased()`, `Sequence.map`, `Sequence.reduce`, `Sequence.count(where:)`, `Collection.first`, regex literals, custom operators, computed properties, `@Transient` properties, and opaque `@Attribute(.codable)` `[iOS 27+]` blobs. *(Note: plain nested `Codable` struct properties can work in `#Predicate` on newer OSes such as iOS 26–27 / macOS 27 when SwiftData expands them into SQLite columns, but may fail on older iOS 17–18 runtimes or complex/collection payloads — test on your minimum deployment target!)*
- **Dynamic & compound filters `[iOS 27+]`:** Use `Predicate(all:)` / `Predicate(any:)` (or `predicate.evaluate($0)` on iOS 17–26) instead of fetching the whole table and filtering in SwiftUI `body`.

## `@Model` Class Inheritance (`[iOS 26+]`)

Use `@Model` inheritance only for genuine **IS-A** hierarchies that benefit from polymorphic queries and relationships; prefer protocols or an enum discriminator when subtypes share few properties or queries are mostly shallow. Keep hierarchies shallow to avoid migration complexity.

```swift
@Model class Trip {
    var name: String
    init(name: String) { self.name = name }
}

@available(iOS 26, *)
@Model class BusinessTrip: Trip {
    var expenseCode: String
    init(name: String, expenseCode: String) {
        self.expenseCode = expenseCode
        super.init(name: name)
    }
}

// Required: list BOTH parent and every subclass in Schema — an unlisted subclass saves with no error and is never stored
let schema = Schema([Trip.self, BusinessTrip.self])

// Subclass filtering in #Predicate uses `is`. `as?` compiles but throws `unsupportedPredicate` on fetch
let onlyBusiness = #Predicate<Trip> { $0 is BusinessTrip }
// To filter on a subclass's own properties, fetch the subclass
let engineering = FetchDescriptor<BusinessTrip>(predicate: #Predicate { $0.expenseCode == "ENG" })
```

- Mark `@Model` subclasses with `@available(iOS 26, *)` (required even on iOS 26 deployment targets when macro expansion enforces subclass availability).
- Always include **both** base and child classes in `Schema([...])` when creating `ModelContainer`.

## SwiftData + CloudKit Constraints

When a `ModelConfiguration` syncs via CloudKit:
- **Never use `@Attribute(.unique)` or `#Unique`** — unsupported by CloudKit and breaks local store operations too when CloudKit is enabled.
- **Every stored property** must either be optional or provide a default value.
- **Every relationship** must be optional (CloudKit imports records independently and eventually consistently).
- `#Index` `[iOS 18+]` and `@Model` inheritance `[iOS 26+]` **are** supported with CloudKit on their respective OS versions.
- Never use `PersistentIdentifier` as a cross-device identity (CloudKit, Spotlight, or iOS 27 `SyncableEntity` App Intents) — mint and store a stable domain `UUID` attribute instead.

## Concurrency & `@ModelActor` Traps (#17–#20)

`SwiftData.ModelContext` is explicitly **non-`Sendable`** (`@available(*, unavailable, message: "contexts cannot be shared across concurrency contexts")` in SDK headers), and `@Model` instances are never `Sendable`.

### The `@ModelActor` Main-Thread Trap

```swift
// Bad: initializing a @ModelActor on @MainActor (or in a plain `nonisolated async` function under
// Swift 6.2 Approachable Concurrency / `NonisolatedNonsendingByDefault`) runs on the main thread!
@MainActor
func startImport(container: ModelContainer) async throws {
    let importer = ArticleImporter(modelContainer: container) // Runs on main thread!
    try await importer.importBatch(items)
}

// Good (Swift 6.2+): mark the entry point `@concurrent` (or use `Task.detached` on older toolchains)
// so BOTH actor initialization AND the call execute off @MainActor!
@ModelActor
actor ArticleImporter {
    func importBatch(_ items: [ArticleDTO]) throws {
        for item in items {
            modelContext.insert(Article(dto: item))
        }
        try modelContext.save()
    }
}

@concurrent
func runBackgroundImport(container: ModelContainer, items: [ArticleDTO]) async throws {
    let importer = ArticleImporter(modelContainer: container)
    try await importer.importBatch(items)
}
```

- **Handoff & temporary IDs:** Never pass `@Model` objects across actors or tasks. Pass `PersistentIdentifier` (`Sendable`) or immutable `Sendable` DTO structs. **Caveat:** just like Core Data's temporary `NSManagedObjectID`, a `PersistentIdentifier` is temporary (starts with `"t"`) until the first `modelContext.save()` and **changes after save** — always save before storing or handing off `persistentModelID`, then re-fetch via `modelContext.model(for: id)` (or a `#Predicate { $0.persistentModelID == id }` fetch when deletion is possible).
- **Saving (`ModelContext` vs. Core Data):** Autosave timing on `mainContext` is unpredictable and background `ModelContext(container)` instances do not reliably autosave — call `try modelContext.save()` explicitly when durability matters. Unlike Core Data's `NSManagedObjectContext` (where Rule #22 guards with `hasPersistentChanges`), `ModelContext.save()` is safe to call directly without checking `modelContext.hasChanges`.

## Queries, Views, Observers & Persistent History (#26–#30)

- **`@Query` belongs only inside SwiftUI `View`s:** Never place `@Query` in view models, stores, or services — it will not operate outside a SwiftUI view. Outside views, use `ModelContext.fetch(_:)` or iOS 27 `ResultsObserver`.
- **Bound & optimize fetches:** Set `fetchLimit`, `relationshipKeyPathsForPrefetching`, and `propertiesToFetch` on `FetchDescriptor`. Use `try modelContext.fetchCount(descriptor)` instead of `fetch(descriptor).count` (note: `fetchCount` is a point-in-time snapshot and does not live-update SwiftUI views unless re-triggered).
- **Sectioned queries & observers `[iOS 27+]`:** Use `@Query(sectionBy:)` for grouped SwiftUI lists, `ResultsObserver` (`@Observable`) to drive view models / UIKit controllers from live queries, and `HistoryObserver` (`@Observable`, `Sendable`) + `HistoryDescriptor` (`sortBy` `[iOS 26+]`) to react to remote, extension, or background writes.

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

- Set up a `VersionedSchema` and `SchemaMigrationPlan` early (even while using only lightweight stages) so future schema changes have an explicit baseline.
- Never mutate a shipped `VersionedSchema` enum in place — add a new `VersionedSchema` (with a bumped `Schema.Version`) and append `MigrationStage.lightweight(fromVersion:toVersion:)` or `MigrationStage.custom(fromVersion:toVersion:willMigrate:didMigrate:)`.
- Inside `willMigrate` / `didMigrate`, use the *version-specific* nested model types (`SchemaV1.Article`, `SchemaV2.Article`), keep custom logic idempotent, and save before exiting the stage. Put backfills in `willMigrate`: a `didMigrate` that throws is never run again.

## Core Data ↔ SwiftData Coexistence

When running Core Data and SwiftData side by side on the **same SQLite store**:
- Build the merged model using `_SwiftData_CoreData`'s **static** `NSManagedObjectModel.makeManagedObjectModel(for:mergedWith:)` `[iOS 26+]` (the old instance method was deprecated in iOS 26 and **obsoleted in iOS 27**).
- Keep entity names, attribute names/types, and relationship inverses identical between `.xcdatamodeld` and `@Model` declarations.
- Bridge cross-stack identity with a dedicated domain `UUID` attribute — `NSManagedObjectID` and `PersistentIdentifier` are **not** interchangeable.
- Propagate cross-stack writes via Persistent History Tracking (`NSPersistentHistoryTrackingKey` + `HistoryDescriptor` / `HistoryObserver`).

- **Find:** `#Predicate` using `.isEmpty == false`, regex literals, `hasPrefix`/`hasSuffix`/`lowercased()`, computed/`@Transient`/opaque `@Attribute(.codable)` properties; `@Model` property named `description` or with `didSet`/`willSet`; multiple `#Unique` macros on one model; `@Relationship(inverse:)` declared on both sides; `@Query` outside a SwiftUI `View`; `@Model` subclass omitted from `Schema([...])` or missing `@available(iOS 26, *)`; unsaved temporary `persistentModelID` handed across actors; `@ModelActor` constructed or called from `@MainActor` (or a plain `nonisolated async` helper under `NonisolatedNonsendingByDefault`); `@Model` objects crossing actor boundaries; `fetch(descriptor).count` instead of `fetchCount`; `#Unique`, non-optional relationships, or non-defaulted required properties on a CloudKit-synced SwiftData schema; shipped `VersionedSchema` edited in place; obsolete instance `model.makeManagedObjectModel(for:mergedWith:)`; `@Attribute(.codable)` on columns filtered in Swift after fetching the whole table.
- **Clear:** `@ModelActor` created and invoked inside a `@concurrent` function (or `Task.detached`), saved `PersistentIdentifier` or `Sendable` DTO handoff, `!$0.rel.isEmpty` / `localizedStandardContains` / `starts(with:)` predicates, `fetchCount` for counts, explicit single-sided `@Relationship(deleteRule:inverse:)`, and both base + child `@Model` types listed in `Schema`.
