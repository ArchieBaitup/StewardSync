# DPIA: automated account provisioning with StewardSync

> Template following the ICO's DPIA structure. It's **pre-filled for Kidz Klub Brighton and Hove** from what we know so far. The customer (controller) must review it, complete the bracketed parts, and sign it off before the first live sync. Have it professionally reviewed.

## 1. Need for a DPIA
- **Large-scale or systematic?** Automated, systematic processing that decides who gets IT access.
- **Vulnerable people involved?** Indirectly: the organisation works with children. **StewardSync never reads children's records** in this version. It reads only adult contacts and users.
- **Conclusion:** a DPIA is good practice and supports the legitimate interests assessment.

## 2. Description of the processing
- **Nature:** StewardSync reads adult contact and user records from CharitySuite, matches them to Microsoft 365 accounts, and applies the organisation's rules:
  - create accounts for people tagged [Volunteer]
  - add them to groups
  - assign licences
  - disable accounts when the tag is removed

  If D5 write-back is on, it then writes the new address back to CharitySuite as the main email, keeping the old personal address in a contact note.
- **Scope:** about [N] volunteers and [N] staff. Data: see the Data Inventory. Frequency: twice a day (06:00 and 18:00 UK time).
- **Context:**
  - Volunteers expect an organisation account for their role.
  - Adult supporters are **not** given accounts (they aren't tagged).
  - Children are excluded.
- **Purposes:** give the right people access quickly, remove access promptly when roles end (safeguarding), and reduce manual admin errors.

## 3. Consultation
[Record who was consulted: DSL / safeguarding lead, trustees, a sample of volunteers, IT support.]

## 4. Necessity and proportionality
- **Lawful basis:** legitimate interests. LIA: the purpose is legitimate; automating it is necessary to keep access accurate; the impact is low, because the data is minimal and it's the same data the volunteer already gave the charity.
- **Minimisation:** StewardSync caches only names, email, mobile, tags and account status. It doesn't read notes, addresses, dates of birth, giving or children's records.
- **Accuracy:** CharitySuite stays the source of truth. Corrections flow through at the next sync.
- **Retention:** see the Retention Policy. Cached records are deleted 30 days after they're removed from CharitySuite.
- **Transparency:** update the privacy notice (template provided).
- **Rights:** handled through CharitySuite and the StewardSync person view.
- **Processor:** DPA in place; UK hosting.

## 5. Risks

| Risk | Likelihood | Severity | Mitigation in StewardSync | Residual |
|---|---|---|---|---|
| Account created for the wrong person (wrong match) | Low | Medium | Never links on name alone. Suggestions need admin approval. Unlinked pairs stay unlinked. | Low |
| Former volunteer keeps access | Medium (manual today) | High (safeguarding) | Automatic disable at the next sync when the tag is removed. Optional grace period. | Low |
| Mass lock-out from a bad tag change or source outage | Low | High | Mass-change hold needs approval. Removals are skipped when source data is incomplete. Dry runs. | Low |
| Unauthorised portal access | Low | High | Invite-only OIDC, roles, step-up for high-risk actions, audit log. | Low |
| Breach of StewardSync hosting | Low | Medium | Data minimisation, encrypted secrets, tenant isolation, UK hosting, encrypted backups. | Low |
| Child data processed in error | Very low | High | The Children module is never read, and no setting turns it on in this version. | Very low |
| Personal email lost after D5 write-back | Low | Low | The old address is saved in a contact note before the email field is changed. | Low |

## 6. Sign-off
- **Measures approved by:** [name, role, date]
- **Residual risks approved by:** [name, role, date]
- **DPO or adviser comments:** [ ]
- **Review date:** [12 months after go-live, or sooner if processing changes]
