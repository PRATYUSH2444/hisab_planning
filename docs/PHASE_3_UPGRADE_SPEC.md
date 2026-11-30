# Phase 3 Upgrade Specification: Zero-Cost Open-Source Receipt OCR & Itemized Splitting

> **Cost Optimization Directive:** At the initial launch stage, zero external LLM API fees (Gemini/OpenAI) shall be incurred for receipt scanning. The entire pipeline uses **100% free, open-source OCR (Python Tesseract / EasyOCR + OpenCV OR client-side Tesseract.js)** paired with a deterministic rule-based regex parser and integer minor-unit financial math.

---

## 1. Architectural Overview & Cost Comparison

| Dimension | Paid AI Vision (Gemini / GPT-4o) | Hisab Open-Source Python / Client OCR |
| :--- | :--- | :--- |
| **API Cost** | \$0.005 – \$0.02 per scan (Variable recurring expense) | **\$0.00 (100% Free forever)** |
| **Data Privacy** | Images sent to third-party AI provider | **100% Private (Processed locally or in self-hosted service)** |
| **Offline Capability** | ❌ Fails without active internet | ✅ **Works offline via client-side WebAssembly / local engine** |
| **Speed** | 3.5 – 6.0 seconds per receipt | **0.8 – 1.8 seconds per receipt** |
| **Rounding Integrity** | Probabilistic (sometimes invents numbers) | **Deterministic (Validated by strict regex & mathematical proofs)** |

```text
[Phone Camera / Upload]
         │
         ▼
[Image Preprocessing (OpenCV / Canvas)]
   • Grayscale conversion
   • Contrast stretching
   • Deskew & rotation
   • OTSU adaptive thresholding (for faded thermal paper)
         │
         ▼
[Open-Source OCR Engine]
   • Python FastAPI (pytesseract / easyocr) OR
   • Client-Side tesseract.js (WebAssembly)
         │
         ▼
[Deterministic Regex Line-Item Parser]
   • Merchant name extraction
   • Date detection (DD/MM/YYYY, YYYY-MM-DD)
   • Line items & quantities: (Dish Name) (Qty) (Price)
   • Tax lines: CGST (2.5%), SGST (2.5%), VAT, Service Tax
   • Grand Total & Subtotal
         │
         ▼
[Mathematical Self-Validation]
   • Checks: Sum(Line Items) + Taxes + Tips == Grand Total
   • If mismatch: Flags specific line for 1-tap manual edit
         │
         ▼
[Tap-to-Claim Itemized Split UI]
   • Tap members who shared each dish
   • Prorate taxes and tips proportionally via largest-remainder
   • Commit to Chukta Ledger in exact minor units (paise)
```

---

## 2. Image Preprocessing Pipeline (OpenCV / Python)

Faded thermal receipts, shadows, and tilted camera shots are cleaned using an automated computer vision pipeline before OCR extraction:

```python
import cv2
import numpy as np

def preprocess_receipt(image_bytes: bytes) -> np.ndarray:
    # 1. Decode image from bytes
    nparr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    # 2. Convert to Grayscale
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # 3. Increase Contrast (CLAHE - Contrast Limited Adaptive Histogram Equalization)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    contrast = clahe.apply(gray)

    # 4. Denoise
    denoised = cv2.fastNlMeansDenoising(contrast, h=10)

    # 5. Adaptive Thresholding (Otsu binarization for clear black text on white paper)
    _, binary = cv2.threshold(denoised, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

    return binary
```

---

## 3. Deterministic Regex & Rule-Based Line-Item Parser

The raw extracted text lines are passed through a deterministic parser that categorizes each line:

### 3.1 Regular Expressions for Key Fields

```python
import re
from typing import List, Optional, Dict, Any

# 1. Date Detection
DATE_PATTERNS = [
    r'(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})',
    r'(\d{4}[/-]\d{1,2}[/-]\d{1,2})',
    r'(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{2,4})'
]

# 2. Tax & Service Charge Identifiers
TAX_KEYWORDS = re.compile(r'\b(cgst|sgst|igst|vat|tax|gst|service\s*charge|service\s*tax)\b', re.IGNORECASE)

# 3. Grand Total Identifiers
TOTAL_KEYWORDS = re.compile(r'\b(total|grand\s*total|net\s*amount|amount\s*payable|bill\s*amount|total\s*due)\b', re.IGNORECASE)
SUBTOTAL_KEYWORDS = re.compile(r'\b(sub\s*total|subtotal|food\s*total|items\s*total)\b', re.IGNORECASE)

# 4. Line Item Matching: (Name) (Qty optional) (Price)
# Matches: "Butter Chicken 2 780.00" or "Garlic Naan 120.00"
ITEM_PATTERN = re.compile(r'^(.*?)(?:\s+(\d+)\s+|\s+)([\d,]+\.\d{2}|[\d,]+)$')
```

### 3.2 Parser Logic & Fallbacks

1. **Header Identification:** First 3 non-empty lines typically contain the Restaurant or Store name.
2. **Line Item Extraction:**
   - Any line containing a price at the right margin is checked.
   - If the line matches `TOTAL_KEYWORDS` or `TAX_KEYWORDS`, it is routed to taxes or total.
   - Otherwise, it is parsed as an individual food or grocery item: `{ name: string, qty: number, priceMinor: integer }`.
3. **Price Normalization:** All decimal amounts (e.g. `450.50`) are parsed into safe integer minor units (`45050` paise) using integer multiplication: `Math.round(floatVal * 100)`.
4. **Self-Balancing Integrity Check:**
   $$\text{Computed Total} = \sum(\text{Items}) + \text{Taxes} + \text{Service Charge}$$
   - If $|\text{Computed Total} - \text{Extracted Total}| \le 2$ (minor unit rounding leeway), the parser accepts the bill automatically.
   - If there is a larger discrepancy, the UI highlights the unverified line item with a yellow badge, allowing the user to tap and adjust it in 2 seconds.

---

## 4. API Contract & Endpoint

### Endpoint: `POST /api/ocr/scan`

* **Request:** Multipart form data (`file`: image/jpeg, image/png, application/pdf) OR JSON `{ "r2Key": "trips/123/receipts/xyz.jpg" }`.
* **Response Contract (`packages/contracts`):**
  ```typescript
  export interface OcrReceiptItem {
    id: string;
    name: string;
    quantity: number;
    priceMinor: number; // e.g. 45000 = ₹450.00
  }

  export interface OcrReceiptResult {
    merchant: string;
    date: string;
    currency: string;
    subtotalMinor: number;
    taxMinor: number;
    tipMinor: number;
    totalMinor: number;
    items: OcrReceiptItem[];
    confidence: "high" | "medium" | "low";
  }
  ```

---

## 5. Tap-to-Claim Itemized Split UI Specification

* **Screen Location:** Inside [`apps/web/src/screens/AddExpense.tsx`](file:///c:/Users/praka/Downloads/hisab/apps/web/src/screens/AddExpense.tsx).
* **Interactions:**
  1. User clicks **"Scan Receipt"** or takes a photo from the phone camera.
  2. OCR engine processes image and renders the **Itemized Bill Card**.
  3. **Claiming Dishes:**
     - Next to each dish (e.g., *"Butter Chicken: ₹450"*), circles representing all trip members appear.
     - Tapping a member toggles them on/off for that dish.
     - Multiple members sharing a dish split that specific dish equally among themselves.
  4. **Automatic Proportional Tax Distribution:**
     - Taxes, VAT, and service charges are not split equally; they are automatically prorated according to each person's consumed dish total.
     - Formula:
       $$\text{Member's Tax} = \text{Total Tax} \times \left(\frac{\text{Member's Dishes Subtotal}}{\text{Total Bill Subtotal}}\right)$$
     - Uses the **Largest-Remainder Algorithm** (`splitByWeights`) from `packages/core/src/split.ts` to ensure 100% exact minor-unit conservation (zero lost paise).

---

## 6. Implementation Prompt for Engineer / AI Agent

Copy and execute the following prompt to build Phase 3 end-to-end:

```markdown
# 🚀 Engineering Prompt: Phase 3 Zero-Cost OCR & Itemized Bill Splitting

You are tasked with implementing Phase 3 of Hisab in `c:\Users\praka\Downloads\hisab` with ZERO recurring AI/LLM token costs.

## Requirements:
1. **OCR Engine:**
   - Implement free, open-source OCR using Tesseract (via `tesseract.js` for zero-server-cost client execution or Python FastAPI microservice with `pytesseract` + OpenCV).
   - Preprocess receipt images (grayscale, contrast adjustment, adaptive thresholding).
   - Implement deterministic regex parser extracting merchant, date, items, taxes, and total into `OcrReceiptResult`.

2. **Cloudflare R2 Vault:**
   - Enable presigned receipt upload and retrieval in `services/ledger-svc`.
   - Attach stored `r2Key` to the expense record.

3. **Itemized Split UI (`apps/web` & `apps/mobile`):**
   - In `AddExpense.tsx`, add "Scan Receipt" button triggering camera/file upload.
   - Render extracted items with tap-to-claim member selector pills.
   - Automatically prorate taxes and service charges using `splitByWeights()`.
   - Provide inline edit inputs so users can adjust any item name or price if text was smudged.

4. **Invariants:**
   - All financial numbers must remain safe integer minor units.
   - 100% TypeScript type safety across `@hisab/contracts`, `@hisab/core`, and `@hisab/api-client`.
   - Zero regression across existing E2E tests (`pnpm --filter @hisab/gateway test`).
```
