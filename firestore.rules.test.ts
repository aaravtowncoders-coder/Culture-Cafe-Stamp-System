import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesContent = fs.readFileSync('firestore.rules', 'utf8');

test('Dirty Dozen Security Rules Verification — Structural & Logic Gates', () => {
  // 1. Default deny catch-all exists
  assert.ok(rulesContent.includes('match /{document=**} {\n      allow read, write: if false;\n    }'));

  // 2. Email verification required for all write operations
  assert.ok(rulesContent.includes('request.auth.token.email_verified == true'));

  // 3. Identity binding to request.auth.uid on every entity blueprint
  assert.ok(rulesContent.includes('data.ownerUid == request.auth.uid'));

  // 4. Shadow field injection blocked via hasOnly() on every entity
  assert.ok(rulesContent.includes("data.keys().hasOnly(['id', 'cafeId', 'customerId', 'staffId', 'staffName', 'billAmount', 'isWelcome', 'earnedAt', 'expiresAt', 'status', 'rewardId', 'ownerUid'])"));

  // 5. Path ID poisoning blocked via isValidId()
  assert.ok(rulesContent.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));

  // 6. Value poisoning blocked via strict type & range checks
  assert.ok(rulesContent.includes('data.billAmount is number && data.billAmount >= 0'));

  // 7. String boundary enforcement on all fields
  assert.ok(rulesContent.includes('data.description is string && data.description.size() >= 1 && data.description.size() <= 300'));

  // 8. Indian mobile phone regex guard
  assert.ok(rulesContent.includes("data.phone.matches('^[6-9][0-9]{9}$')"));

  // 9. Immutable fields protected on update
  assert.ok(rulesContent.includes('incoming().customerId == existing().customerId'));

  // 10. Terminal state locking on stamps and rewards
  assert.ok(rulesContent.includes("existing().status == 'active'"));
  assert.ok(rulesContent.includes("existing().status == 'unlocked'"));

  // 11. Query Enforcer on allow list
  assert.ok(rulesContent.includes('allow list: if isSignedIn() && (existing().ownerUid == request.auth.uid || isAdmin());'));

  // 12. Audit log immutability
  assert.ok(rulesContent.includes('allow update, delete: if false;'));
});
