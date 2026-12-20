# Data Processing Agreement (template)

> **Template for professional legal review before use.** It's structured to meet UK GDPR Article 28(3). Square brackets mark things to fill in.

**Between:** [Customer organisation name], registered charity / company no. [ ] ("the Controller")
**and:** [Operator legal name], company no. [ ] ("the Processor")
**Service:** StewardSync identity automation ("the Service")
**Date:** [ ]

## 1. Subject matter and duration
The Processor processes personal data to provide the Service: creating, updating, disabling and reporting on the Controller's user accounts in Microsoft 365 and/or Google Workspace, based on records in the Controller's CharitySuite or ChurchSuite account. This agreement lasts as long as the Service agreement, plus the deletion period in clause 10.

## 2. Nature and purpose
The Service:
- reads source records
- matches them to cloud accounts
- applies rules the Controller configures
- makes the resulting account changes
- optionally writes the new organisation email address back to the source (keeping the previous address in a contact note)
- keeps an audit log

## 3. Types of personal data and data subjects
- **Data subjects:** the Controller's volunteers, staff and other adults whose records the Controller's rules select, and the Controller's portal administrators. Children's records are not processed.
- **Data:** as listed in the Data Inventory (Annex A): names, email addresses, mobile numbers, tag and group memberships, account identifiers and status, change history, and audit events. No special category data is intended to be processed (see clause 3.2).
- **3.2** The Controller won't configure tags or fields that reveal special category data for processing unless it has documented a lawful basis and condition in its DPIA.

## 4. Controller's instructions
The Processor processes personal data only on the Controller's documented instructions. These consist of this agreement, the Service terms, and the configuration the Controller sets in the Service (rules, mappings, settings and approvals). If the Processor believes an instruction breaks data protection law, it will tell the Controller.

## 5. Confidentiality
Everyone authorised to process the data is bound by confidentiality. The Processor's staff have no standing access to the Controller's data. Access needs a support grant the Controller issues in the Service, which is time-limited, read-only and audited.

## 6. Security (Article 32)
The Processor implements the measures in the Security Overview (Annex B). These include tenant isolation enforced by the database, encryption of secrets, role-based access, append-only audit logging, encrypted backups and UK hosting.

## 7. Sub-processors
The Controller gives general authorisation for the sub-processors in Annex C. The Processor will give 30 days' notice of any addition or replacement. The Controller may object on reasonable data-protection grounds; if the parties can't resolve the objection, the Controller may terminate the affected part of the Service. The Processor imposes equivalent data-protection terms on each sub-processor and remains liable for them.

## 8. International transfers
Data is hosted in the UK. No transfer outside the UK happens without the Controller's prior written agreement and an appropriate safeguard (adequacy regulations or the IDTA / UK Addendum).

## 9. Assistance
The Processor will help the Controller, taking into account the nature of the processing:
- to respond to data subject requests (the Service's person view and source-first design support this)
- with DPIAs and prior consultation
- with security and breach obligations

## 10. Return and deletion
When the Service ends, the Controller may export its data during a 30-day period. After that, the Processor deletes the Controller's data from the live system. Backups containing it expire within [30] days. The Processor confirms deletion in writing on request. Accounts in the Controller's own Microsoft 365 or Google tenant are not affected.

## 11. Breach notification
The Processor notifies the Controller without undue delay, and in any case within 24 hours of becoming aware of a personal data breach affecting the Controller's data. The notice includes the information in Article 33(3), as far as it's available.

## 12. Audits
The Processor makes available the information needed to show compliance with Article 28. It allows audits by the Controller or its appointed auditor, with reasonable notice, at most once a year unless there's been a breach.

## 13. Liability and law
[Per the Service agreement.] This agreement is governed by the law of England and Wales.

**Annex A:** Data Inventory (`docs/compliance/data-inventory.md`, as at the date of signing)
**Annex B:** Security Overview (`docs/compliance/security-overview.md`)
**Annex C:** Sub-processor register (`docs/compliance/subprocessors.md`)
