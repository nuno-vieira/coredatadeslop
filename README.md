# Core Data Deslop (`coredatadeslop.com`)

The 30 commandments of Core Data & SwiftData modeling, Swift 6 concurrency, safe migrations, and fast queries — covering Apple persistence APIs through **iOS 27 / macOS 27** and **Swift 6.2+**.

[Website](https://coredatadeslop.com/) · [Install](#install) · [Rules](#rules) · [Supported stacks](#supported-stacks)

---

Inspired by [`dbdeslop.com`](https://dbdeslop.com/) and [`AvdLee/Core-Data-Agent-Skill`](https://github.com/AvdLee/Core-Data-Agent-Skill). Built with read-only Audit Mode, Design Mode, **Find / Clear** audit filters, Coverage ledgers, and SDK-verified 2024–2026 Core Data & SwiftData APIs.

## Install

```sh
npx skills add nuno-vieira/coredatadeslop
```

In Claude Code:

```text
/plugin marketplace add nuno-vieira/coredatadeslop
/plugin install coredatadeslop@coredatadeslop
```

With `degit`:

```sh
npx degit nuno-vieira/coredatadeslop/skills/coredatadeslop .agents/skills/coredatadeslop
```

## Usage

Give your agent the Markdown URL or invoke the installed skill:

```text
# Review a branch diff
Audit the Core Data and SwiftData changes in this branch with coredatadeslop.

# Full persistence audit
Audit our Core Data layer with coredatadeslop and rank confirmed defects.

# Design a model & migration
Design a Core Data model, staged migration, and Swift 6 concurrency boundary with coredatadeslop.
```

Audits are read-only.

## Rules

Rules tagged `[design]` apply to new entities, models, and designs rather than untouched legacy models.

### Model & schema

1. Enforce invariants in `.xcdatamodeld` and `validateFor*`, not only in UI or Swift wrappers
2. Keep each fact in one place using derived or composite attributes
3. Declare every relationship's inverse and delete rule deliberately
4. Pair every unique constraint with an explicit merge policy
5. Use `NSSecureCoding` transformers and external storage for large blobs
6. Choose sound attribute types and model optionality honestly

### Migrations & stores

7. Never mutate a shipped `.xcdatamodel` version in place
8. Use staged migrations `[iOS 17+]` for non-lightweight schema evolution
9. Defer expensive lightweight cleanup on large stores
10. Handle store load errors, destruction, and 2026 SDK changes safely
11. Test against SQLite, not only `NSInMemoryStoreType`

### Stack & contexts

12. Encapsulate the stack and gate access until stores finish loading
13. Configure merge policies deliberately on every context
14. Wire change merging and transaction authors consistently
15. Pin query generations intentionally and unpin/advance them
16. Scope child contexts, App Groups, and file protection carefully

### Threading & concurrency

17. Respect context confinement — don't be fooled by iOS 26's `Sendable` `NSManagedObjectContext`
18. Never pass `NSManagedObject` across contexts or tasks; hand off permanent `NSManagedObjectID`s or `Sendable` DTOs
19. Prefer `async perform` over `performAndWait`, and never block the main thread
20. Never slap `@unchecked Sendable` onto `NSManagedObject` subclasses
21. Use typed `NotificationCenter` messages `[iOS 27+]` and match actor isolation to payload safety

### Saving & batches

22. Save only when persistent changes exist, and never save inside a loop
23. Handle save errors explicitly and recover context state
24. Write safe `NSManagedObject` lifecycle hooks
25. Account for everything batch requests bypass
26. Complete the Persistent History pipeline — and purge history safely

### Fetches & performance

27. Eliminate N+1 faulting and per-item fetch loops
28. Push counts, existence checks, and aggregates into SQLite
29. Bound every list fetch and control memory on bulk work
30. Index queried columns in `.xcdatamodel` and write index-usable predicates

## Supported stacks

| Layer | Covered |
| --- | --- |
| Frameworks | Core Data (iOS 14–27 / macOS 11–27), SwiftData (iOS 17–27), `_SwiftData_CoreData` coexistence |
| Swift & Concurrency | Swift 6.0–6.4 strict concurrency, `defaultIsolation(MainActor)`, iOS 26 `Sendable` annotations, iOS 27 typed `NotificationCenter` messages |
| Cloud & Extensions | `NSPersistentCloudKitContainer`, App Group shared stores, Persistent History Tracking |
| UI & Testing | `@FetchRequest`, `@Query`, `NSFetchedResultsController` + Diffable Data Sources, `ResultsObserver` / `HistoryObserver` `[iOS 27+]`, SQLite `/dev/null` parity & migration tests |

## Development

```sh
node scripts/validate.mjs     # frontmatter, contiguous 1..30 rules, BFS links & anchors, manifests
node scripts/build-site.mjs   # generate static site in dist/ (GitHub Pages)
```

## License

Released under the [MIT](LICENSE) License.
