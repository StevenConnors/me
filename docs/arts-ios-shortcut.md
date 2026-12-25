# "Send to Arts" iOS Shortcut

Uploads photos from Apple Photos to the /arts inbox. The Devin Automation, run on demand, identifies them and posts drafts to /admin/arts for review.

The Shortcut is optional: the photo picker at `/admin/arts` does the same job from Safari with your signed-in session and no token.

## Build it (Shortcuts app → + → name it "Send to Arts")
1. Tap the (i) button → turn on **Show in Share Sheet**, set **Receive** to **Images**. Under "If there's no input", choose **Ask For Photos** (allow multiple).
2. **Text**: paste your import token. Rename the variable to `Token`.
3. **Text**: `arts-` followed by the **Current Date** variable, formatted as ISO 8601. Rename it `Batch`.
4. **Repeat with Each** item in **Shortcut Input**:
   1. **Get Details of Images** → **Date Taken** (from Repeat Item). Format it with **Format Date** → ISO 8601, include time.
   2. **Get Details of Images** → **Location** (from Repeat Item), then **Get Details of Locations** → **Latitude**, and again → **Longitude**.
   3. **Resize Image** Repeat Item to width 2048 (auto height).
   4. **Convert Image** to JPEG, quality 0.8, **Preserve Metadata** off.
   5. **Get Contents of URL**: `https://yujitanaka.com/api/admin/arts/uploads`, Method **POST**, header `Authorization` = `Bearer ` + `Token`, Request Body **Form**:
      - `file` (File) → Converted Image
      - `takenAt` (Text) → Formatted Date
      - `latitude` / `longitude` (Text) → Latitude / Longitude
      - `album` (Text) → optional, e.g. museum name
      - `batchId` (Text) → `Batch`

Date and location are sent as separate form fields and stored privately, so the image bytes carry no GPS.
5. After the repeat: **Show Notification** "Sent N photos to Arts" (use **Count** of Shortcut Input).

## Use it
Select photos in Apple Photos (include wall labels and exhibition text) → Share → **Send to Arts**. Photos without location still upload; they are grouped by time and appearance only.
Uploading the same photo again is a no-op.
