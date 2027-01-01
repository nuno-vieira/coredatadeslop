# CloudKit Extension Pack (`NSPersistentCloudKitContainer`)

`NSPersistentCloudKitContainer` mirrors Core Data SQLite stores to CloudKit private, shared, or public databases. Its schema rules are far stricter than local Core Data — and Production CloudKit schemas are **immutable**.

## Schema Invariants Required by CloudKit (#1, #3, #4)

Every entity included in a CloudKit-synced configuration (`usedWithCloudKit="YES"`) must satisfy:

| Requirement | Why it breaks if violated |
| --- | --- |
| **No unique constraints** | Rejected at store load / CloudKit schema initialization. Deduplicate post-import via Persistent History or deterministic sync keys instead. |
| **All relationships optional** | CloudKit syncs records independently and can import a child before its parent arrives. |
| **Every relationship has an inverse** | Required for CloudKit reference mirroring. |
| **No `Deny` delete rule** | Unsupported in CloudKit sync; use `Nullify` or `Cascade`. |
| **Every non-optional attribute has a default value** (or is optional) | Older app versions may write records without newly added fields. |
| **No `Undefined` or `ObjectID` attribute types** | Unsupported by CloudKit record types. |
| **Immutable Production schema** | Once deployed to CloudKit Production, you can **only add** new record types and new optional/defaulted fields — you can never delete fields, rename fields, or change field types! |

- **Local-only + CloudKit multi-store split:** Keep transient caches, large local scratch data, or entities requiring unique constraints in a separate `.xcdatamodel` Configuration whose `NSPersistentStoreDescription` has `cloudKitContainerOptions = nil`.

## Setup, Schema Initialization, and Deduplication

```swift
let container = NSPersistentCloudKitContainer(name: "Model")
guard let description = container.persistentStoreDescriptions.first else { fatalError() }

description.cloudKitContainerOptions = NSPersistentCloudKitContainerOptions(
    containerIdentifier: "iCloud.com.example.app"
)
// Required for CloudKit change tracking & UI sync
description.setOption(true as NSNumber, forKey: NSPersistentHistoryTrackingKey)
description.setOption(true as NSNumber, forKey: NSPersistentStoreRemoteChangeNotificationPostOptionKey)
```

- **Never leave `try container.initializeCloudKitSchema()` enabled in Release builds** — it is a Development-only helper to push schema to the CloudKit Development container before promoting in CloudKit Dashboard. Gate it behind `#if DEBUG` and a dedicated launch flag.
- **Store ordering for `public` / `shared` databases:** Set `options.databaseScope = .public` or `.shared` explicitly; check write permissions before mutating shared records using `container.canUpdateRecord(forManagedObjectWith:)`, `container.canDeleteRecord(forManagedObjectWith:)`, and `container.canModifyManagedObjects(in:)`.

## Monitoring CloudKit Sync Events (#21)

### iOS 27+ (Typed `AsyncMessage`)

```swift
// Store the token in a property: observation ends as soon as it is deallocated
eventToken = NotificationCenter.default.addObserver(
    of: container,
    for: .eventChanged
) { message in
    let event = message.event // NSPersistentCloudKitContainer.Event (Sendable)
    if let error = event.error {
        // Surface quota exceeded, account unavailable, or partial failure diagnostics
    }
}
```

### Pre-iOS 27 (`Notification`)

Observe `NSPersistentCloudKitContainer.eventChangedNotification` scoped to `object: container`, reading `notification.userInfo?[NSPersistentCloudKitContainer.eventNotificationUserInfoKey] as? NSPersistentCloudKitContainer.Event`.

- Track `event.type` (`.setup`, `.import`, `.export`), `event.endDate != nil` (completion), `event.succeeded`, and `event.error`.
- Remember `Event` notifications fire on the CloudKit private serial queue — hop to `@MainActor` before touching UI state.

## Persistent History & CloudKit (#26)

`NSPersistentCloudKitContainer` relies on Persistent History Tracking internally to track local writes awaiting export.
- **Never aggressively purge Persistent History** on a CloudKit-backed store using an arbitrary date cutoff or a single local token — deleting history transactions before CloudKit exports them silently drops local edits from syncing to iCloud!

## Cross-Version Compatibility & Cross-Device Identity

Because old and new app versions sync against the same CloudKit container simultaneously:
1. Only add optional or defaulted attributes/relationships (never repurpose an existing attribute's semantics).
2. Consider a `schemaVersion` integer attribute when newer records rely on semantics older clients should skip or preserve untouched.
3. Never use local per-device identifiers (`NSManagedObjectID` or SwiftData's `PersistentIdentifier`) to reference synced records across devices — including CloudKit links, Core Spotlight indices, or iOS 27 `SyncableEntity` App Intents. Store an immutable domain `UUID` attribute instead.

## Diagnostics

```bash
log stream --predicate 'process == "cloudd" AND message CONTAINS "iCloud.com.example.app"'
log stream --predicate 'process == "apsd" OR process == "dasd"'
```

- **Find:** `uniquenessConstraints`, `deletionRule="Deny"`, non-optional relationships, missing inverses, or non-optional attributes without `defaultValueString` in a `usedWithCloudKit="YES"` configuration; `initializeCloudKitSchema` called unconditionally in production code; manual `deleteHistory(before:)` running blindly on a CloudKit store; removed `NSPersistentStoreUbiquitous*` keys still present.
- **Clear:** Entities isolated in a separate local-only `.xcdatamodel` Configuration (`cloudKitContainerOptions == nil`) that use unique constraints or `Deny` delete rules.
