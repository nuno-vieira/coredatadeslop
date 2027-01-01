# Fetch requests, indexing, and performance

Most Core Data performance bugs come from firing N+1 faults, pulling whole object graphs to compute a count, scanning unindexed predicates, or letting background contexts retain tens of thousands of objects.

## Contents

1. [Eliminating N+1 faulting and fetch loops (#27)](#eliminating-n1-faulting-and-fetch-loops-27)
2. [Counts, existence checks, and SQLite aggregates (#28)](#counts-existence-checks-and-sqlite-aggregates-28)
3. [Bounded fetches and memory management (#29)](#bounded-fetches-and-memory-management-29)
4. [`.xcdatamodel` fetch indexes, predicates, and FRC caches (#30)](#xcdatamodel-fetch-indexes-predicates-and-frc-caches-30)

## Eliminating N+1 faulting and fetch loops (#27)

Every un-prefetched relationship accessed in a loop over fetched `NSManagedObject`s fires a separate SQLite `SELECT` fault:

```swift
// Bad: 1 query for 200 articles + 200 fault queries for category = 201 SQLite round trips
let articles = try context.fetch(Article.fetchRequest())
let rows = articles.map { ($0.title, $0.category?.name) }

// Good: 2 constant queries total regardless of article count
let request = Article.fetchRequest()
request.relationshipKeyPathsForPrefetching = ["category"]
let articles = try context.fetch(request)
```

- **Eliminate per-ID fetch loops:** Replace `for id in serverIDs { fetch(predicate: "id == %@", id) }` with one `NSPredicate(format: "id IN %@", serverIDs)` fetch (chunked at ~500–999 items if the list can be huge to stay under SQLite parameter limits).
- **Avoid over-prefetching:** Only prefetch relationships you actually read for the fetched batch; prefetching deep to-many graphs into `viewContext` bloats memory.
- **Find:** `for` / `map` / `compactMap` over fetched managed objects touching relationship properties where the `NSFetchRequest` omits `relationshipKeyPathsForPrefetching`; `context.fetch(` inside a `for` loop.
- **Clear:** Loops over tiny constant lists (< 5 known categories), or relationships replaced by a derived attribute (e.g. `categoryName` derived from `category.name`).

## Counts, existence checks, and SQLite aggregates (#28)

Never hydrate managed objects just to count, test existence, or sum a column:

```swift
// Bad: faults and hydrates every matching Article into memory
let count = try context.fetch(request).count
let exists = !(try context.fetch(request)).isEmpty

// Good: executes SELECT COUNT(*) in SQLite with zero object allocation
let count = try context.count(for: request)

// Good: existence check stops at 1 row
request.fetchLimit = 1
let exists = try context.count(for: request) > 0
```

- **ID-only fetches:** When passing results to another context or batch delete, set `request.resultType = .managedObjectIDResultType` (`NSFetchRequest<NSManagedObjectID>`).
- **SQLite aggregates:** Use `resultType = .dictionaryResultType` with `NSExpressionDescription` (`@sum`, `@min`, `@max`, `@avg`, `count:`) and `propertiesToGroupBy` to aggregate directly in SQLite:

```swift
let request = NSFetchRequest<NSDictionary>(entityName: "Article")
request.resultType = .dictionaryResultType

let sumDesc = NSExpressionDescription()
sumDesc.name = "totalViews"
sumDesc.expression = NSExpression(forFunction: "sum:", arguments: [NSExpression(forKeyPath: "views")])
sumDesc.expressionResultType = .integer64AttributeType

request.propertiesToFetch = ["categoryName", sumDesc]
request.propertiesToGroupBy = ["categoryName"]
```

- **Find:** `context.fetch(...).count`, `context.fetch(...).isEmpty`, `context.fetch(...).first != nil` without `fetchLimit = 1`, or `.reduce(0)` summing numeric properties over an unbounded fetch.
- **Clear:** Checking `.count` on an array already fetched and used immediately afterward for rendering.

## Bounded fetches and memory management (#29)

### Fetch bounds & projections

- **List / FRC fetches:** Always set `fetchBatchSize` (typically 20–50) so Core Data faults rows in fixed-size SQLite windows rather than materializing thousands of objects at once.
- **Top-N / single-row fetches:** Set `fetchLimit` and explicit `sortDescriptors` (without `sortDescriptors`, SQLite row order is unspecified).
- **Partial faults (`propertiesToFetch`):**
  - On `.managedObjectResultType`, `propertiesToFetch` creates *partial faults* — accessing any property *not* listed immediately fires a full SQLite fault per object!
  - For strict column projections (read-only summaries, search suggestions, DTO extraction), use `resultType = .dictionaryResultType` with `propertiesToFetch` (and `returnsDistinctResults = true` if deduplicating).
- **`returnsObjectsAsFaults = false`:** Only use for small, bounded result sets where every object's properties will be read immediately; never combine with large unbounded fetches.

### Memory bounds on bulk imports

An `NSManagedObjectContext` strongly holds inserted, updated, and deleted objects until they are saved. Fetched objects stay alive while your code, or another live object's relationship, references them:

```swift
try await container.performBackgroundTask { context in
    for chunk in incomingItems.chunked(into: 500) {
        try autoreleasepool {
            for item in chunk {
                let entity = Article(context: context)
                entity.apply(item)
            }
            try context.saveIfNeeded()
            context.reset() // Releases all registered objects from memory
        }
    }
}
```

- **Find:** `NSFetchedResultsController` or growing-table `NSFetchRequest` without `fetchBatchSize` or `fetchLimit`; `fetch(request).first` missing `fetchLimit = 1`; `returnsObjectsAsFaults = false` without a small `fetchLimit`; large background import loops without chunked `save()` + `reset()` + `autoreleasepool`.
- **Clear:** Small bounded tables (e.g. user settings, < 50 fixed lookup rows).

## `.xcdatamodel` fetch indexes, predicates, and FRC caches (#30)

### Fetch Indexes (`NSFetchIndexDescription`)

Declare Fetch Indexes in `.xcdatamodel` for attributes frequently used in `WHERE` predicates, unique/lookup keys, and `ORDER BY` sorts:
- **Composite index order:** Put equality columns first and range/sort columns last (e.g. `(channelId, createdAt DESC)` for `channelId == %@ ORDER BY createdAt DESC`).
- **Avoid over-indexing:** Every extra index slows inserts and updates; index only queried paths verified with `-com.apple.CoreData.SQLDebug 4` (`EXPLAIN QUERY PLAN`; level 3 doesn't print it).
- **Shipped entities:** Indexes aren't part of the version hash, so adding one migrates nothing. Set a new `versionHashModifier` on the entity in the same model version, or only fresh installs get the index.

### Index-usable predicates

- **String search:** `name CONTAINS[cd] %@` forces a full table scan in SQLite. For prefix search on large tables, add a derived attribute `searchName = canonical:(name)`, index `searchName`, and query **`searchName BEGINSWITH[n] %@`** with a pre-folded search term (`.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)` — with `.current`, a Turkish device folds `I` to `ı` and matches nothing). Plain `BEGINSWITH` compiles to `NSCoreDataStringSearch(...)` and scans every row; the `[n]` (normalized/binary) modifier emits `>= ? AND < ?` so SQLite can actually use the B-tree index! For full-text search, use `NSCoreDataCoreSpotlightDelegate` or SQLite FTS.
- **Half-open date ranges:** Write `createdAt >= %@ AND createdAt < %@` rather than `BETWEEN` to avoid double-counting boundary timestamps.
- **Predicate safety:** Never interpolate user input into `NSPredicate(format: "name == '\(userInput)'")` (format-string injection / crash on `%`, `'`, `\`); always bind values with `%@` and keypaths with `%K`.
- **Compound predicates:** Put the cheapest, most selective indexed predicate first inside `NSCompoundPredicate(andPredicateWithSubpredicates:)`, and prefer avoiding `SUBQUERY` or `OR` across unindexed branches when a simpler indexed fetch works.

### `NSFetchedResultsController` `cacheName` trap

Passing a non-nil `cacheName` persists section metadata to disk. If you later mutate `fetchRequest.predicate` or `fetchRequest.sortDescriptors` without first calling `NSFetchedResultsController<T>.deleteCache(withName: cacheName)`, Core Data throws an exception or displays corrupted sections. Pass `cacheName: nil` for dynamic queries.

- **Find:** `NSPredicate(format:` using Swift string interpolation `\(`; `CONTAINS[cd]` or `MATCHES` on large entities with no derived search key; hot lookup attributes missing `<fetchIndex>` in `.xcdatamodel/contents`; `NSFetchedResultsController(..., cacheName: "...")` whose predicate or sort descriptors change at runtime without `deleteCache(withName:)`.
- **Clear:** `CONTAINS[cd]` on small (< 500-row) user lists; static `cacheName` on an FRC whose predicate and sort descriptors never change.
