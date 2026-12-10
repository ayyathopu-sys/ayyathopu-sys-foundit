# Limitations

These lines are true for this build.

- Matching is keyword and rule based. It is a shortlist for staff, not an ownership decision.
- The weights, caps and bands are guesses. They are not tuned on real items.
- Photo auto-fill is a suggestion and can be wrong. It is off without a vision key.
- Google ADK is not used. One vision call needs no agent framework, and the brief forbids calling rules "AI".
- No image-similarity scoring, OCR, SSO, SMS, push notifications or transit integrations.
- No email. Owners read messages in the app only.
- Verification is manual, by staff, in person. The app never decides ownership.
- No automatic duplicate-photo check. A photo hash is stored, but nothing compares it yet.
- No rate limit on auto-fill or on any route. Security headers and origin checks are in place, but one signed-in staff
  account could call the vision model many times per minute and spend the key's quota.
- Photo upload has no retry on a weak connection. The browser resizes the photo to lower the failure chance.
- EXIF stripping is done by the browser canvas re-encode, not by a server image library.
- The prototype uses D1 on the folder's own stack, not Supabase, so there is no Postgres Row Level Security. The same
  access rules run as server code and are only as good as that code.
- No 90-day purge job. The privacy page says the plan is 90 days, and that no delete job exists yet.
- No self-service account or data deletion. Staff can close a report; deletion is manual.
- One venue. Multi-venue, airport and transit workflows are separate projects.
- Not security-audited and not reviewed for legal compliance, for example India's DPDP Act.
- Do not use real personal data, real ID photos or real student records before that review.
- Demo pairs match because they were designed to match. That proves the flow, not accuracy.
