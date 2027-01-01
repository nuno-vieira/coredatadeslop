# Model configuration and schema invariants

Core Data's `.xcdatamodeld` is the schema boundary. Invariants enforced only in SwiftUI forms or repository helpers are silently bypassed by background imports, extensions, and other contexts.

## Contents

1. [Model invariants and validation (#1)](#model-invariants-and-validation-1)
2. [Single source of truth: derived & composite attributes (#2)](#single-source-of-truth-derived--composite-attributes-2)
3. [Inverse relationships and delete rules (#3)](#inverse-relationships-and-delete-rules-3)
4. [Unique constraints and merge policies (#4)](#unique-constraints-and-merge-policies-4)
5. [`NSSecureCoding` transformables and binary blobs (#5)](#nssecurecoding-transformables-and-binary-blobs-5)
6. [Attribute types and optionality (#6)](#attribute-types-and-optionality-6)

## Model invariants and validation (#1)

Declare structural rules in `.xcdatamodeld` (non-optional flags, min/max numeric bounds, string length, regex) and cross-property business rules in `NSManagedObject` validation overrides so every `context.save()` enforces them:

```swift
// Good: cross-property invariant enforced on every non-batch save
nonisolated final class InvoiceEntity: NSManagedObject {
    @NSManaged var statusRaw: String
    @NSManaged var paidAt: Date?

    override func validateForInsert() throws {
        try super.validateForInsert()
        try validatePaymentConsistency()
    }

    override func validateForUpdate() throws {
        try super.validateForUpdate()
        try validatePaymentConsistency()
    }

    private func validatePaymentConsistency() throws {
        if statusRaw == "paid", paidAt == nil {
            throw NSError(
                domain: "InvoiceValidation",
                code: 1001,
                userInfo: [NSLocalizedDescriptionKey: "Paid invoices must record paidAt."]
            )
        }
    }
}
```

- **Batch caveat:** `NSBatchInsertRequest` still enforces model-level required/min/max/regex rules (one bad row fails the whole request) but skips `validateFor*`. `NSBatchUpdateRequest` skips both and can write values the model forbids. Validate payloads before building batch updates.
- **Validation error inspection:** Multiple failures wrap in `CocoaError.validationMultipleErrors` with `error.userInfo[NSDetailedErrorsKey] as? [NSError]`. Single failures expose `CocoaError.validationObject`, `.validationKey`, `.validationPredicate`, and `.validationValue`.
- **Find:** `.xcdatamodel/contents` attributes marked `optional="YES"` where Swift code force-unwraps (`!`) or comments say "always set"; enum raw-value strings with no validation or constraint; `validate*` overrides that forget `try super.validateForInsert()`.
- **Clear:** CloudKit-backed entities where attributes must be optional or have default values by CloudKit requirement (document and validate in `validateFor*`).

## Single source of truth: derived & composite attributes (#2)

Manually updating `articlesCount`, `categoryName`, or `searchName` in Swift drifts whenever a second writer, background sync, or batch write mutates the source property.

### Derived attributes (iOS 13+)

Configure derived attributes in `.xcdatamodel` so SQLite/Core Data maintains them automatically on save and refresh:

| Use case | Derivation expression | Replaces |
| --- | --- | --- |
| Child count | `articles.@count` | Manually incrementing `articlesCount` |
| Denormalized parent property | `category.name` | Copying `category.name` on every update |
| Diacritic/case-folded search key | `canonical:(name)` | Duplicate Swift normalizers + slow `CONTAINS[cd]` |
| Last-modified timestamp | `now()` | Remembering to bump `updatedAt` in every writer |
| Related sum | `articles.views.@sum` | Maintaining cached totals in Swift |

- Derived attributes are updated **on save or refresh**, not live in memory before save. Never assign to a derived attribute manually.
- Avoid paired flags like `isArchived: Bool` alongside `archivedAt: Date?` — store `archivedAt` alone and derive `var isArchived: Bool { archivedAt != nil }` in Swift, or validate consistency in `validateFor*`.

### Composite attributes (iOS 17+)

Replace ad-hoc dictionaries, JSON blobs, or flattened `addressStreet`/`addressCity`/`addressZip` columns with `NSCompositeAttributeDescription` (`AttributeType.composite`):

```swift
// Model: Address composite (street: String, city: String, postalCode: String)
// Supports predicate keypaths directly in SQLite without Transformables:
fetchRequest.predicate = NSPredicate(format: "address.city == %@", "Amsterdam")
```

- Composite attributes support keypath predicates and nesting without custom `ValueTransformer` boilerplate, and avoid firing relationship faults for embedded value structs.
- **Find:** Stored `*_count`, `total_*`, `lowercase*`, or `is_*` beside `*_at` attributes in `.xcdatamodel/contents` without `derived="YES"`; JSON-encoded `Data`/`String` columns queried in memory after fetching all rows.
- **Clear:** Named immutable point-in-time snapshots (e.g. `unitPriceAtPurchase`, `senderNameSnapshot`) that intentionally freeze historical values.

## Inverse relationships and delete rules (#3)

Every Core Data relationship needs a deliberate inverse and delete rule in `.xcdatamodel/contents`:

- **Always define an inverse:** Omitting an inverse triggers Xcode warnings, corrupts in-memory graph consistency on delete/undo, and fails CloudKit schema validation.
- **Choose delete rules deliberately:**
  - `Nullify` (default): Safe for optional associations (e.g. deleting a tag nullifies references, deleting a category detaches articles).
  - `Cascade`: Use for strict ownership where children have no meaning without the parent (e.g. `Channel -> Message` cache, `Order -> OrderLine`). **Never** cascade from user/profile/config entities into financial ledgers, invoices, or audit logs.
  - `Deny`: Prevents deleting a parent while children remain (throws `CocoaError.validationRelationshipDeniedDelete`). **Not supported by CloudKit.**
  - `No Action`: Leaves dangling references unless your code manually cleans up every target; treat as a defect unless explicitly documented.
- **Find:** `relationship` XML elements in `.xcdatamodel/contents` missing `inverseName=`, using `deletionRule="No Action"`, or using `deletionRule="Cascade"` on financial/audit/shared parent entities.
- **Clear:** Explicit `Cascade` on local cache hierarchies where deleting the parent is meant to purge cached children.

## Unique constraints and merge policies (#4)

Uniqueness constraints (`uniquenessConstraints` in `.xcdatamodel`) enforce deduplication in SQLite (`UNIQUE`), including compound constraints like `["channelId", "messageId"]`.

```swift
// Bad: unique constraint declared on entity, but context keeps default NSMergePolicy.error
let bg = container.newBackgroundContext()
// Saving a duplicate throws CocoaError.managedObjectConstraintMerge (133021)

// Good: pick Swift 6-safe NSMergePolicy.* static property matching writer semantics
// (Legacy global `var` constants like NSMergeByPropertyObjectTrumpMergePolicy fail in Swift 6!)
// Upsert / server-sync writer: incoming properties replace stored ones
bg.mergePolicy = NSMergePolicy.mergeByPropertyObjectTrump

// Read-mostly or keep-existing-record writer: store values win
viewContext.mergePolicy = NSMergePolicy.mergeByPropertyStoreTrump
```

- **Direction matters:** `NSMergePolicy.mergeByPropertyStoreTrump` discards incoming conflicting property values in favor of what is already in SQLite; `NSMergePolicy.mergeByPropertyObjectTrump` overwrites stored values with the new object's properties (what server-sync upserts want when the payload carries every attribute).
- **Partial payloads lose data:** An upsert through `save()` writes the *whole* new object, so attributes the import never set (`isFavorite`, a local note, an ID minted in `awakeFromInsert`) go back to `nil`/default and unset to-one relationships are cleared. Fetch existing rows with one `IN %@` query and update them, or use `NSBatchInsertRequest` under the same policy, which only writes the keys you pass.
- **CloudKit conflict:** Unique constraints are **unsupported** in `NSPersistentCloudKitContainer` configurations. Deduplicate CloudKit records asynchronously via Persistent History or deterministic IDs instead ([pack/cloudkit.md](pack/cloudkit.md)).
- **SQLite NULL behavior:** A unique constraint on nullable attributes allows multiple `NULL` rows in SQLite. Make constrained attributes non-optional (or enforce non-nil in validation).
- **Find:** `uniquenessConstraints` in `.xcdatamodel/contents` while any writer context leaves `mergePolicy` unset (defaults to `NSMergePolicy.error`), uses `mergeByPropertyStoreTrump` on a sync upsert context, inserts partial payloads under `mergeByPropertyObjectTrump` on an entity with local-only attributes, or lives in a `usedWithCloudKit="YES"` configuration.
- **Clear:** Contexts that intentionally use `NSMergePolicy.error` and catch `CocoaError.managedObjectConstraintMerge` (`userInfo[NSPersistentStoreSaveConflictsErrorKey] as? [NSConstraintConflict]`; the typed `persistentStoreSaveConflicts` is `nil` here) to resolve conflicts explicitly.

## `NSSecureCoding` transformables and binary blobs (#5)

### Secure Value Transformers

Never leave a Transformable attribute's `valueTransformerName` blank or set to `NSKeyedUnarchiveFromData` (insecure, emits runtime warnings, and breaks under `NSSecureCoding` enforcement).

```swift
@objc(ColorValueTransformer)
final class ColorValueTransformer: NSSecureUnarchiveFromDataTransformer {
    static let name = NSValueTransformerName(rawValue: String(describing: ColorValueTransformer.self))

    override static var allowedTopLevelClasses: [AnyClass] {
        [UIColor.self]
    }

    static func register() {
        ValueTransformer.setValueTransformer(ColorValueTransformer(), forName: name)
    }
}
```

- Call `ColorValueTransformer.register()` **before** `loadPersistentStores`.
- Prefer `NSSecureUnarchiveFromDataTransformer` subclasses over hand-rolled `NSKeyedArchiver`/`NSKeyedUnarchiver` boilerplate when transforming `NSSecureCoding` types; for Swift `Codable` structs, encode to `Data` (`Binary Data` attribute) or use a `Composite` attribute `[iOS 17+]`.

### Large Binary Data

Storing images, PDFs, or audio blobs inline in SQLite inflates database pages, bloats WAL checkpoints, and degrades fetch cache locality:

- Enable `allowsExternalBinaryDataStorage="YES"` on `Binary Data` attributes that can exceed ~100 KB–1 MB, or store media files in Application Support / Caches and persist only the relative path/identifier (deleting orphaned files only after commit, never in `prepareForDeletion`).
- **Find:** `attributeType="Transformable"` in `.xcdatamodel/contents` missing `valueTransformerName=` or using `NSKeyedUnarchiveFromData`; `ValueTransformer.setValueTransformer` called *after* `loadPersistentStores`; `Binary Data` attributes holding media/attachments without `allowsExternalBinaryDataStorage="YES"`.
- **Clear:** Small `Binary Data` fields (hashes, tokens, small JSON payloads < 16 KB) stored inline for fast single-page reads.

## Attribute types and optionality (#6)

- **Money & exact decimals:** Use `Decimal` (`NSDecimalNumber`) or `Integer 64` minor units (cents). Never store currency in `Double` or `Float`.
- **Integer widths:** Use `Integer 64` for timestamps-in-ms, byte counts, snowflake IDs, or external 64-bit server IDs (`Integer 16`/`Integer 32` silently overflow).
- **Dates:** Core Data's `Date` attribute stores a UTC `TimeInterval` (seconds since 2001-01-01 reference date). Store instants in `Date`, never formatted local-timezone strings. Note sub-microsecond precision limits if used as strict tiebreakers.
- **Model vs Swift optionality:** Core Data's `.xcdatamodel` `Optional` flag is a *save-time* validation rule, not a compile-time initializer guarantee. Avoid non-optional `@NSManaged var foo: String` backed by an optional `.xcdatamodel` attribute — reading a `nil` row silently gives an empty `String` or `Data`, and crashes for `Date`, `UUID`, or `URL`.
- **Find:** `attributeType="Double"` or `"Float"` on `price*`/`amount*`/`balance*`; `attributeType="Integer 16"` or `"Integer 32"` on external IDs or byte counters; non-optional `@NSManaged` properties whose `.xcdatamodel` attribute has `optional="YES"` and no default value.
- **Clear:** Non-optional `@NSManaged` properties whose `.xcdatamodel` attribute is `optional="NO"` with a non-nil default or guaranteed assignment in `awakeFromInsert()`.
