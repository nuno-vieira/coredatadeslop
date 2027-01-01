# SwiftUI & UIKit Integration Pack (`@FetchRequest`, FRC, Diffable Data Sources)

UI layers sit directly on `viewContext` (`@MainActor`). Most UI Core Data slop comes from running synchronous fetches inside SwiftUI `body`, mutating objects without saving or rolling back, holding `NSManagedObject` snapshots in diffable data sources, or corrupting FRC caches.

## SwiftUI (`@FetchRequest` & `@SectionedFetchRequest`)

- **Inject `viewContext` cleanly:** Pass `.environment(\.managedObjectContext, store.container.viewContext)` at the scene root, and verify stores are loaded before rendering data-dependent views.
- **Never execute `context.fetch(...)` directly inside `var body: some View`:** Every state invalidation re-runs SQLite I/O on the main thread. Use `@FetchRequest` / `@SectionedFetchRequest` (for simple view-bound lists) or an `@Observable` / `@MainActor` controller backed by `NSFetchedResultsController` (for complex dynamic queries, pagination, or `fetchBatchSize` control).
- **Dynamic predicates/sorts:** Configure `nsPredicate` / `nsSortDescriptors` on the `FetchedResults` binding (iOS 15+) or pass query parameters into a dedicated child view's `init` constructing `FetchRequest(fetchRequest:)` with `fetchBatchSize` set — never rebuild an unbounded fetch on every keystroke without debouncing.
- **Deleted-object safety in SwiftUI rows:** Guard `article.isDeleted || article.managedObjectContext == nil` (or pass immutable `Sendable` row view models) when a row can animate out during a concurrent background delete.
- **Don't trigger saves from `body` or un-debounced `onChange`:** Save on user commit, debounced task cancellation, or `scenePhase == .background`.

## UIKit (`NSFetchedResultsController` + Diffable Data Sources)

### Always key `NSDiffableDataSourceSnapshot` on `NSManagedObjectID`

Never use `NSManagedObject` directly as the diffable item identifier — `NSManagedObject` equality/hashing is reference/ID-based, so mutating attributes doesn't trigger cell reconfigurations unless handled explicitly, and passing managed objects across snapshot queues risks thread-confinement crashes.

```swift
@MainActor
final class ArticlesViewController: UICollectionViewController, NSFetchedResultsControllerDelegate {
    private var dataSource: UICollectionViewDiffableDataSource<String, NSManagedObjectID>!
    private var frc: NSFetchedResultsController<Article>!

    func setupFRC(in viewContext: NSManagedObjectContext) throws {
        let request = Article.fetchRequest()
        request.sortDescriptors = [NSSortDescriptor(keyPath: \Article.createdAt, ascending: false)]
        request.fetchBatchSize = 25
        request.relationshipKeyPathsForPrefetching = ["category"]

        frc = NSFetchedResultsController(
            fetchRequest: request,
            managedObjectContext: viewContext,
            sectionNameKeyPath: nil,
            cacheName: nil // Keep nil whenever predicate or sort descriptors can change!
        )
        frc.delegate = self
        try frc.performFetch()
    }

    nonisolated func controller(
        _ controller: NSFetchedResultsController<any NSFetchRequestResult>,
        didChangeContentWith snapshot: NSDiffableDataSourceSnapshotReference
    ) {
        let typed = snapshot as NSDiffableDataSourceSnapshot<String, NSManagedObjectID>
        MainActor.assumeIsolated {
            // Reconfigure items whose properties changed while staying at the same NSManagedObjectID
            var updated = typed
            let existing = Set(dataSource.snapshot().itemIdentifiers)
            let reloadIDs = typed.itemIdentifiers.filter { id in
                guard existing.contains(id),
                      let obj = controller.managedObjectContext.registeredObject(for: id) else { return false }
                return obj.isUpdated || obj.hasChanges
            }
            if !reloadIDs.isEmpty {
                updated.reconfigureItems(reloadIDs)
            }
            dataSource.apply(updated, animatingDifferences: view.window != nil)
        }
    }
}
```

### FRC Audit Traps

1. **Non-nil `cacheName` with mutable predicates/sorts:** Mutating `frc.fetchRequest.predicate` or `sortDescriptors` without calling `NSFetchedResultsController<T>.deleteCache(withName:)` throws an `NSInternalInconsistencyException` or produces broken section counts.
2. **Missing `sectionNameKeyPath` as first sort descriptor:** The primary `NSSortDescriptor` must match `sectionNameKeyPath` ordering, or sections duplicate and jump erratically.
3. **`performFetch()` on a background context driving UI directly:** Always bind UI-driving FRCs to `viewContext` (`mainQueueConcurrencyType`) with `automaticallyMergesChangesFromParent = true`.
4. **Cell configuration with `object(with:)` instead of `existingObject(with:)`:** Use `try? viewContext.existingObject(with: objectID) as? Article` inside cell providers so transiently deleted rows degrade gracefully instead of crashing with `NSObjectInaccessibleException`.

- **Find:** `viewContext.fetch(` inside SwiftUI `var body`; `NSDiffableDataSourceSnapshot<..., SomeManagedObject>`; `NSFetchedResultsController` with `cacheName != nil` alongside predicate/sort mutation; `sectionNameKeyPath` not matching `sortDescriptors.first`; `viewContext.object(with:)` in diffable cell providers.
- **Clear:** `NSFetchedResultsController` with `cacheName: nil`, `fetchBatchSize > 0`, `NSManagedObjectID` diffable identifiers, and `try? viewContext.existingObject(with:)`.
