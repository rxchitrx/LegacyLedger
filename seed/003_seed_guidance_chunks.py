"""Refresh the built-in guidance library using the official links below.

Run after the SQL migrations: .venv/bin/python seed/003_seed_guidance_chunks.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from legacyledger.db import get_pg_conn
from legacyledger.rag.embeddings import (
    embed_texts,
    embedding_backend_info,
    hash_embedding,
    neural_embedding_space,
    to_pgvector_literal,
)


# Each article contains short, independently searchable paraphrases.
ARTICLES = (
    (
        "RBI · Commercial Banks — Responsible Business Conduct Directions (Oct 2026)",
        "https://rbi.org.in/scripts/NotificationUser.aspx?Id=13140&Mode=0",
        (
            ("BANK_ACCOUNT", "¶¶ 283–286 · Registered nominee documents",
             "For a commercial-bank deposit with a valid nominee, submit the bank’s claim form, the depositor’s death certificate, and an officially valid document for the nominee’s identity and address. The bank verifies the death and identity and checks for any known court restraint. With the stated conditions met, probate and a succession certificate are unnecessary."),
            ("BANK_ACCOUNT", "¶¶ 283–286 · Joint account and survivorship",
             "Check the account mandate before choosing a claim form. A surviving holder can use the survivorship procedure where the account has a valid survivorship clause. A joint account without that clause may need the legal-heir route. A joint-account nominee’s claim becomes available after all joint depositors die. The bank’s payment under its mandate does not settle competing inheritance rights."),
            ("BANK_ACCOUNT", "¶¶ 287–289 · No nominee, simplified claim",
             "For an eligible commercial-bank claim without a nominee or survivorship clause, the threshold is ₹15 lakh or a higher amount set by the bank. The route assumes no will, competing claim, or known court restraint. Expect a claim form, death certificate, identity and address proof, an indemnity, applicable non-claimant heir consent, and proof or a qualifying declaration of heirship. A third-party surety is unnecessary under this route."),
            ("BANK_ACCOUNT", "¶ 290 · No nominee, above the bank threshold",
             "An above-threshold claim can use a succession certificate with the base documents. The directions also specify a route using heirship evidence or a qualifying sworn affidavit with additional documents, including indemnity and any applicable heir consent. The bank may ask for a third-party surety on that route."),
            ("BANK_ACCOUNT", "¶¶ 291–294 · Will or competing claims",
             "Tell the bank if a will exists, heirs disagree, or a court order affects payment. These cases use separate procedures. A disputed claim may require probate, letters of administration, a succession certificate, or a court order, depending on the case."),
            ("BANK_ACCOUNT", "¶¶ 319–321 · Settlement timeline and claim delay",
             "A commercial bank has up to 15 calendar days to settle a deceased depositor’s claim once all required documents are received. Ask for an acknowledgment and note when the file became complete so you can follow up if settlement is delayed."),
            ("BANK_ACCOUNT", "Annexes V–IX · Bank claim forms",
             "The directions attach a nominee or survivor claim form, a legal-heir claim form, an indemnity form, a no-objection or disclaimer form, and a declaration about legal heirs. Use the annexes that correspond to your claim route."),
            ("FIXED_DEPOSIT", "Section E · Fixed deposit claim on death",
             "A bank fixed or term deposit is covered by the deceased deposit procedure. Start by checking whether the deposit was solely or jointly held and whether a nominee or survivor is recorded. Use the appropriate nominee, survivor, or heir claim form and ask the bank about the term deposit’s maturity and payout options."),
            ("FIXED_DEPOSIT", "¶¶ 296–297 · Early withdrawal from a joint fixed deposit",
             "Check for a specific premature-withdrawal mandate before requesting early payment on the death of a joint term depositor. A standard survivorship instruction for payment at maturity may not by itself permit early withdrawal without the legal heirs’ involvement."),
        ),
    ),
    (
        "RBI · Complaint Management System",
        "https://cms.rbi.org.in/",
        (
            ("BANK_ACCOUNT", "RBI CMS · Escalate a bank service complaint",
             "Keep the claim acknowledgment, correspondence, and bank complaint reference. RBI’s Complaint Management System is the official portal for lodging and tracking eligible complaints about regulated banks."),
            ("FIXED_DEPOSIT", "RBI CMS · Escalate a fixed deposit claim delay",
             "Raise the issue with the bank and retain its complaint reference, death claim acknowledgment and response. For an eligible unresolved banking complaint, use RBI’s Complaint Management System to lodge and track the case."),
        ),
    ),
    (
        "AMFI · Procedure to claim units after a unitholder dies",
        "https://www.amfiindia.com/investor/become-mf-distributor?zoneName=deathOfUnitHolder",
        (
            ("MUTUAL_FUND", "Forms 1 and 2 · Surviving joint holders",
             "Use AMFI Form 1 to remove a deceased second or third holder. Use Form 2 for transmission to surviving joint holders when the first holder dies. Check the document matrix for attachments and send the request through the AMC or its transfer agent."),
            ("MUTUAL_FUND", "Form 3 · Nominee or legal heir",
             "If the sole holder or all joint holders have died, first check whether a nominee is recorded. Use the current transmission document matrix to choose the required documents and route. AMFI Form 3 is the transmission request for eligible simplified and non-QTP cases."),
            ("MUTUAL_FUND", "Form QTP · Quick Transmission Process",
             "The Quick Transmission Process has a dedicated form and eligibility conditions. Compare the folio, claimant relationship and documentation against the current AMFI matrix before choosing QTP instead of the usual transmission form."),
            ("MUTUAL_FUND", "Document matrix · Legal heir and no nomination",
             "If the folio has no nominee, consult the legal-heir row in the current matrix. AMFI provides separate formats for indemnity, affidavit and no-objection declarations, as well as bank attestation. Which documents apply depends on the claim route."),
            ("MUTUAL_FUND", "Forms 4 and 5 · Hindu Undivided Family folios",
             "For a Hindu Undivided Family folio, use the form for transmission to the new Karta if the HUF continues. AMFI lists a distinct form for cases involving dissolution. Consult the annexures for any declaration, attestation or indemnity needed."),
        ),
    ),
    (
        "AMFI · Mutual fund nomination",
        "https://www.amfiindia.com/investor/become-mf-distributor?zoneName=nomination",
        (
            ("MUTUAL_FUND", "Claiming units · Minor nominee and guardian",
             "For a minor nominee, prepare proof of guardianship along with proof of the unitholder’s death and the applicable identity and KYC paperwork. Check the current transmission matrix for the permitted guardian, signature and age documents."),
        ),
    ),
    (
        "SEBI · Standardised transmission of securities (July 2026)",
        "https://www.sebi.gov.in/legal/circulars/jul-2026/ease-of-doing-investment-and-ease-of-doing-business-simplification-and-standardisation-of-the-framework-for-transmission-of-securities_103030.html",
        (
            ("DEMAT_EQUITY", "Circular · Determine the demat transmission route",
             "Start with the depository participant and determine if the deceased was a joint holder, a sole holder with a nominee, or a sole holder without a nominee. Use the standardised route and documentation for your case, including the Quick Transmission Process where applicable."),
            ("MUTUAL_FUND", "Circular · Current standardised transmission framework",
             "Use the July 2026 SEBI circular with the current AMC or AMFI document matrix. The standardised framework covers transmission on death. Choose the current prescribed form for your holding and claimant type before collecting signatures or obtaining attestation."),
        ),
    ),
    (
        "CDSL · Depository Participant services",
        "https://www.cdslindia.com/DP/Services.html",
        (
            ("DEMAT_EQUITY", "Transmission · Registered nominee",
             "When the sole holder or all joint holders of a CDSL demat account die, contact the depository participant for transmission. Give the participant the transmission form and death certificate, and confirm the receiving demat account and identity requirements."),
            ("DEMAT_EQUITY", "Transmission · Surviving joint holders",
             "When one of several joint demat holders dies, the surviving holder route applies. Contact the depository participant with proof of death and ask what account details are needed to transfer or retain the holdings in the surviving names."),
        ),
    ),
    (
        "SEBI Investor · SCORES",
        "https://investor.sebi.gov.in/sebi_scores.html",
        (
            ("MUTUAL_FUND", "Complaints · Escalate a transmission delay",
             "Raise a mutual fund transmission issue with the AMC or transfer agent and retain the acknowledgment. SEBI’s SCORES portal lets investors file, track and seek review of eligible securities-market complaints."),
            ("DEMAT_EQUITY", "Complaints · Escalate a depository issue",
             "Retain the participant’s response and transmission reference. Use SCORES to lodge and monitor an eligible complaint about a depository participant or other covered entity."),
        ),
    ),
    (
        "LIC · Claims settlement requirements",
        "https://www.licindia.in/web/guest/policy-conditions",
        (
            ("INSURANCE", "Death claims · Notify LIC and collect paperwork",
             "Notify the branch that services the policy. LIC lists a claimant statement, a certified death-register extract and the policy document as standard items. Further requirements can depend on the policy and claimant’s status."),
            ("INSURANCE", "Death claims · No nomination or proof of title",
             "If the LIC policy lacks an effective nomination or assignment, ask the branch what establishes your right to receive the proceeds. LIC lists evidence of title for applicable claims. Different rules can apply to policies taken under the Married Women’s Property Act."),
            ("INSURANCE", "Death claims · Accident and early claim evidence",
             "For an accidental or unnatural death, LIC may require certified police or post-mortem records. For an early claim after the policy starts or is revived, LIC may also need records from the treating doctor, hospital or employer."),
        ),
    ),
    (
        "LIC · Death claim forms",
        "https://www.licindia.in/en/web/guest/download-forms",
        (
            ("INSURANCE", "Forms 3783 and 3783A · Regular LIC life policies",
             "LIC’s forms page links the claimant statement (3783) and an alternative form (3783A) that may be used for qualifying policies that have run for at least three years. Verify the correct form and any assignment documents with the servicing branch."),
        ),
    ),
    (
        "LIC · New Jeevan Dhara II customer information sheet",
        "https://licindia.in/documents/d/guest/cis-_new-jeevan-dhara-ii?download=true#page=4",
        (
            ("INSURANCE", "Claims procedure table · LIC death claim timeline with or without investigation",
             "For this LIC product, the customer information sheet lists 15 days for a death claim without investigation and 45 days for a decision and payment on an early death claim requiring investigation. For another policy, check its customer information sheet and confirm the applicable clock with the insurer."),
        ),
    ),
    (
        "IRDAI · Bima Bharosa grievance process",
        "https://bimabharosa.irdai.gov.in/Home/OurProcess",
        (
            ("INSURANCE", "Grievances · Insurer, Bima Bharosa and Ombudsman",
             "Keep the policy number, claim reference and insurer’s written response. Bima Bharosa records and tracks insurance complaints. If a registered complaint remains unattended after 15 days or the insurer’s resolution is unsatisfactory, the Insurance Ombudsman may be available subject to its rules."),
        ),
    ),
    (
        "National Savings Institute · Public Provident Fund Scheme, 2019",
        "https://www.nsiindia.gov.in/writereaddata/SchemeRules/PublicProvidentFundSchemeRule.pdf#page=5",
        (
            ("PPF_EPF", "PPF §14 · Claim and close a deceased holder’s PPF",
             "On death, the Public Provident Fund account closes. The nominee or eligible legal heir claims payment through the account office. The scheme provides interest through the end of the month before the payout month."),
        ),
    ),
    (
        "India Post · Forms",
        "https://www.indiapost.gov.in/documents/reports/forms",
        (
            ("PPF_EPF", "Post Office savings · Deceased claim form",
             "If the PPF or other savings account was held at a post office, obtain the deceased claim settlement application from India Post. Ask the account office for the applicable nominee or heir document list and bring the reference for the account being claimed."),
        ),
    ),
    (
        "EPFO · Composite claim process",
        "https://www.epfindia.gov.in/site_docs/PDFs/EPFOUnifiedPortal/Manual_CompositeClaimForm_New.pdf",
        (
            ("PPF_EPF", "EPF death claim · Provident fund, pension and EDLI forms",
             "Separate the employee’s provident fund balance from any survivor pension and Employees’ Deposit Linked Insurance benefit. For the relevant EPFO route, check Form 20 for the provident fund, Form 10D for pension and Form 5IF for EDLI insurance. Check member identification and eligibility before choosing the composite or individual claim process."),
        ),
    ),
)

LEGACY_VERSIONS = ("RBI-MasterDir-2025", "SEBI-CAS-2025", "IRDAI-Claims-2025")


def seed() -> None:
    texts = [
        f"{asset_class.replace('_', ' ')} {section_ref} {content}"
        for _, _, passages in ARTICLES
        for asset_class, section_ref, content in passages
    ]
    vectors = iter(embed_texts(texts, mode="passage"))
    space = neural_embedding_space()
    fallback_vectors = iter(hash_embedding(text) for text in texts) if space else None

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("LOCK TABLE guidance_source IN SHARE ROW EXCLUSIVE MODE")
        cur.execute(
            "DELETE FROM guidance_chunk WHERE source_id IN "
            "(SELECT source_id FROM guidance_source WHERE version = ANY(%s) AND url IS NULL)",
            (list(LEGACY_VERSIONS),),
        )
        for title, url, passages in ARTICLES:
            cur.execute("SELECT source_id FROM guidance_source WHERE version = %s ORDER BY source_id LIMIT 1", (title,))
            row = cur.fetchone()
            if row:
                source_id = row[0]
                cur.execute("UPDATE guidance_source SET url = %s WHERE source_id = %s", (url, source_id))
                cur.execute("DELETE FROM guidance_chunk WHERE source_id = %s", (source_id,))
            else:
                cur.execute(
                    "INSERT INTO guidance_source (version, url) VALUES (%s, %s) RETURNING source_id", (title, url),
                )
                source_id = cur.fetchone()[0]

            for asset_class, section_ref, content in passages:
                embedding = to_pgvector_literal(next(vectors))
                fallback = to_pgvector_literal(next(fallback_vectors)) if fallback_vectors else None
                cur.execute(
                    "INSERT INTO guidance_chunk "
                    "(source_id, asset_class, section_ref, content, embedding, embedding_space, hash_embedding) "
                    "VALUES (%s, %s, %s, %s, %s::vector, %s, %s::vector)",
                    (source_id, asset_class, section_ref, content, embedding, space, fallback),
                )
    info = embedding_backend_info()
    print(f"Seeded {len(texts)} guidance passages from {len(ARTICLES)} official sources "
          f"using {info['backend']} ({info['model']}).")


if __name__ == "__main__":
    seed()
