/**
 * Legacy helper kept for old data migrations only.
 * New guest/bootstrap sessions are anonymous user docs without a fixed phone.
 */
const CANONICAL_GUEST_PHONE = String(
  process.env.CANONICAL_GUEST_PHONE || "000",
).trim();

const isCanonicalGuestPhone = (phone) => {
  if (phone === undefined || phone === null) return false;
  return String(phone).trim() === CANONICAL_GUEST_PHONE;
};

module.exports = {
  CANONICAL_GUEST_PHONE,
  isCanonicalGuestPhone,
};
