# Project Memory

## medical-billing (D:\Personal-Working\medical-billing)
- Single-user GST billing app: Express + Mongoose + EJS + Tailwind v4 (built via `npm run build:css`) + Vanilla JS + pdfkit. No frontend framework (hard user requirement).
- User runs local MongoDB on 127.0.0.1:27017 (managed via MongoDB Compass); dev DB `medical-billing`, test DB `medical-billing-test`. MONGODB_URI lives in `.env` (never hardcode).
- Smoke-test data exists in `medical-billing` DB: owner account prashant@medstore.local / Owner@1234, shop "Sai Medical & General Store", bills SM-0001..SM-0003, medicines master (PAN-O, Dolo 650). Wipe collections for a fresh start.
- Invoice format matches the user's reference (Fragrance Pharmaceutical GST invoice photo, 2026-12): 3-column header (shop | title+logo | party), meta strip (Invoice No/Date/Due Date/Order/BR-LR/Cases/Transport), 16-column items table (S.No/Qty/Mfr/Pack/Product/Batch/Exp/HSN/MRP/P.T.S/P.T.R/Disc./SGST/CGST/Amount/Net Amount — SGST/CGST cols print the % value), GST class summary 5/12/18/28 (+extra rates), payable box (TOTAL/DIS.AMT/SGST/CGST PAYBLE/CR-DR NOTE), Grand Total grey box, words line, Bank Details footer, Authorised Signatory. Mirrored in views/partials/invoice-a4.ejs + pdfService.js. Old reference was Allied Softech style (VAISHANVI MED3.pdf) — replaced.
- Extra data fields (2026-12): Medicine master + bill items have manufacturer/packing/ptr (ptr informational only, never affects totals); ShopSettings + seller snapshot have bankName/bankAccountNo/bankIfsc/bankBranch; settings page has a Bank Details section, bill form has Mfr/Pack/P.T.R inputs, medicines page has Manufacturer/Pack inputs.
- PDF endpoint (`/api/bills/:id/pdf`) is always Content-Disposition inline; the bill-view PDF button and bills-list PDF icon open it in a NEW TAB (user explicitly rejected direct download — do not reintroduce `?download=1`).
- Medicine master: separate /medicines page (add/update upsert-by-name, edit-fill, delete, search); auto-saved on every bill create; fields incl. rate (default selling rate that auto-fills bills). Bill form unit is free text (TAB/CAP...) printed as qty x unit.
- IAB quirks: role-locator clicks on dynamically-added aria-label buttons can time out — use cua.click with getBoundingClientRect coordinates as fallback; PDF viewer tab screenshots time out (verify PDFs via file Read instead).
- Tests: `npm test` (43 tests, node:test). Integration tests need `NODE_ENV=test` (rate limiters skip in test env) and use their own DB.
- Plain `node server.js` does NOT reload backend code — restart the background server task after editing backend files (EJS views reload automatically in dev).
- User communicates in Marathi/Hinglish mixed with English; technical replies in English are fine.
