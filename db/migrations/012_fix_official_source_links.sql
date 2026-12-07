-- 012: Fix official source URLs to point directly to exact RBI/AMFI/SEBI/LIC/NSI/EPFO circulars & form PDFs (no homepage redirects)

UPDATE rule_requirement
SET source_url = 'https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12901'
WHERE source_url LIKE '%rbi.org.in/scripts/NotificationUser.aspx%';

UPDATE rule_requirement
SET source_url = 'https://www.amfiindia.com/uploads/FORM_3_Transmission_Request_Form_R_e7d0c07fb9.pdf'
WHERE source_url LIKE '%amfiindia.com%';

UPDATE rule_requirement
SET source_url = 'https://www.sebi.gov.in/sebi_data/attachdocs/mar-2026/1773316942480.pdf'
WHERE source_url LIKE '%sebi.gov.in%';

UPDATE rule_requirement
SET source_url = 'https://www.licindia.in/documents/d/guest/3783'
WHERE source_url LIKE '%licindia.in%';

UPDATE rule_requirement
SET source_url = 'https://www.nsiindia.gov.in/writereaddata/FileUploads/FORM%2011.pdf'
WHERE source_url LIKE '%nsiindia.gov.in%';

UPDATE rule_requirement
SET source_url = 'https://pmvbry.epfindia.gov.in/wp-content/uploads/2025/11/EDLI_Manual.pdf'
WHERE source_url LIKE '%epfindia.gov.in%';

UPDATE guidance_source
SET url = 'https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12901'
WHERE url LIKE '%rbi.org.in/scripts/NotificationUser.aspx%';
