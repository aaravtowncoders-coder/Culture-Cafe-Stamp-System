# Security Specification — Culture Cafe Loyalty

## 1. Data Invariants
1. Every document across `/cafes/{cafeId}/*` must belong to a valid `cafeId` (`^[a-zA-Z0-9_\-]+$`, max 64 chars) and must bind `ownerUid == request.auth.uid` for authenticated owner/staff sessions.
2. All string fields must enforce explicit `.size()` boundaries matching `firebase-blueprint.json` to prevent resource exhaustion ("Denial of Wallet").
3. Document IDs (`{cafeId}`, `{customerId}`, `{stampId}`, `{rewardId}`, `{offerId}`, `{staffId}`, `{logId}`) must pass `isValidId()` on single-document operations (`get`, `create`, `update`, `delete`).
4. Immutable fields (`id`, `cafeId`, `customerId`, `createdAt`, `earnedAt`, `unlockedAt`, `ownerUid`) cannot be mutated on `update`.
5. Terminal states:
   - A `Stamp` with `status == 'used'` or `status == 'voided'` cannot be modified again unless overridden by `isAdmin()`.
   - A `CustomerReward` with `status == 'redeemed'` or `status == 'cancelled'` cannot be modified again unless overridden by `isAdmin()`.
6. Every `allow list` rule enforces `resource.data.ownerUid == request.auth.uid || isAdmin()` so no client can scrape unauthorized records.

## 2. The "Dirty Dozen" Payloads (Rejected with PERMISSION_DENIED)
1. **Unauthenticated Write**: Creating a stamp with `request.auth == null`.
2. **Unverified Email Write**: Creating an offer when `request.auth.token.email_verified == false`.
3. **Identity Spoofing**: Creating a customer document where `ownerUid != request.auth.uid`.
4. **Shadow Field Injection**: Updating a stamp with an undeclared field `{"isHacked": true}`.
5. **Path ID Poisoning**: Creating a document with a 300-character ID or invalid characters (`$`, `/`).
6. **Value Poisoning**: Setting `billAmount` to a string `"1000"` instead of a number.
7. **Oversized String Exhaustion**: Setting `Offer.description` to a 5,000-character string (exceeds `maxLength: 300`).
8. **Invalid Phone Regex**: Creating a customer with `phone: "12345"` (fails `^[6-9][0-9]{9}$`).
9. **Immutable Field Mutation**: Updating `Customer.createdAt` or `Stamp.customerId` on an existing record.
10. **Terminal State Reversal**: Updating a `Stamp` whose existing `status` is `'voided'` back to `'active'` as a non-admin.
11. **Unauthorized PII Scrape**: Listing `/cafes/culture-cafe/customers` where `resource.data.ownerUid != request.auth.uid`.
12. **Audit Log Tampering**: Attempting to `update` or `delete` an immutable `audit_log` entry.
