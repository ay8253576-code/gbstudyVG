# Security Specification — GB STUDY Firestore Rules

## Data Invariants
1. A `UserProfile` document at `/users/{userId}` can only be read or written by the verified Firebase Auth owner (`request.auth.uid == userId && request.auth.token.email_verified == true`), and its `uid` and `createdAt` are immutable.
2. PII (`email`) is strictly isolated in `/users/{userId}/private/{docId}` (`docId == 'info'`) and cannot be listed or read by non-owners.
3. Every `EnrolledBatch` and `WatchHistoryEntry` subcollection document requires the parent `/users/{userId}` document to exist (`Master Gate`), requires `ownerId == request.auth.uid`, binds `batchId`/`itemId` to the path parameter, enforces `request.time` server timestamps, and blocks shadow/unknown keys.
4. No client write is permitted to `/test/connection`.

## Dirty Dozen Adversarial Payloads
1. Unauthenticated read/write to `/users/uid1`.
2. Unverified email user (`email_verified == false`) creating `/users/uid1`.
3. Cross-user write (`uid2` writing `/users/uid1/enrolledBatches/b1`).
4. Cross-user `list` on `/users/uid1/watchHistory` without owner match.
5. Identity spoofing: `ownerId: "other_uid"` on `/users/uid1/enrolledBatches/b1`.
6. Ghost/shadow field injection: adding `isAdmin: true` or `role: "admin"` to `/users/uid1`.
7. Resource exhaustion: `displayName` or `title` exceeding max length (`> 300` chars).
8. Path ID poisoning: invalid document ID containing slashes or `> 128` chars.
9. Timestamp spoofing: passing past/future `createdAt` or `updatedAt` instead of `request.time`.
10. Immutable field mutation: changing `uid` or `createdAt` on profile update.
11. Orphaned subcollection write: creating `/users/uid1/enrolledBatches/b1` when `/users/uid1` does not exist.
12. Type confusion: passing `watchedAt: "now"` (string) instead of number.
