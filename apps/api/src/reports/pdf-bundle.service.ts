import { Injectable, Inject, Logger } from '@nestjs/common';
import { PDFDocument, PDFPage, PDFFont, StandardFonts, rgb, RGB } from 'pdf-lib';
import QRCode from 'qrcode';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { eq, and, asc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import {
  reimbursementClaims,
  employees,
  receiptFiles,
  workflowInstances,
  workflowDecisions,
  users,
} from '@/db/schema';

interface ApprovalRow {
  stepOrder: number;
  approverName: string;
  decision: string;
  comment: string;
  decidedAt: Date;
}

function makeS3Client(): S3Client {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'us-east-1',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? '',
      secretAccessKey: process.env.S3_SECRET_KEY ?? '',
    },
    forcePathStyle: true,
  });
}

async function fetchS3Bytes(client: S3Client, bucket: string, key: string): Promise<Uint8Array> {
  const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!res.Body) throw new Error('empty S3 response');
  const chunks: Uint8Array[] = [];
  for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
  }
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function drawApprovalChainTable(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  rows: ApprovalRow[],
  startY: number,
): number {
  const PAGE_WIDTH = 595;
  const LEFT = 50;
  const COL_WIDTHS = [30, 100, 80, 210, 90]; // Step, Approver, Decision, Comment, Date
  const ROW_HEIGHT = 16;
  const HEADER_HEIGHT = 18;

  page.drawText('Approval Chain', { x: LEFT, y: startY, size: 10, font: bold });
  let currentY = startY - HEADER_HEIGHT;

  // Header row
  const headers = ['Step', 'Approver', 'Decision', 'Comment', 'Date'];
  let xPos = LEFT;
  page.drawRectangle({
    x: LEFT,
    y: currentY - 2,
    width: PAGE_WIDTH - LEFT * 2,
    height: HEADER_HEIGHT,
    color: rgb(0.9, 0.9, 0.9),
  });
  for (let i = 0; i < headers.length; i++) {
    page.drawText(headers[i]!, { x: xPos + 2, y: currentY + 3, size: 8, font: bold });
    xPos += COL_WIDTHS[i]!;
  }
  currentY -= HEADER_HEIGHT;

  // Data rows
  rows.forEach((row, idx) => {
    const bgColor: RGB = idx % 2 === 0 ? rgb(1, 1, 1) : rgb(0.97, 0.97, 0.97);
    page.drawRectangle({
      x: LEFT,
      y: currentY - 2,
      width: PAGE_WIDTH - LEFT * 2,
      height: ROW_HEIGHT,
      color: bgColor,
    });
    const truncated = row.comment.length > 45 ? `${row.comment.slice(0, 42)}…` : row.comment;
    const dateStr = row.decidedAt.toISOString().slice(0, 10);
    const cells = [
      String(row.stepOrder),
      row.approverName.length > 15 ? `${row.approverName.slice(0, 13)}…` : row.approverName,
      row.decision,
      truncated,
      dateStr,
    ];
    let cellX = LEFT;
    for (let i = 0; i < cells.length; i++) {
      page.drawText(cells[i]!, { x: cellX + 2, y: currentY + 3, size: 7, font });
      cellX += COL_WIDTHS[i]!;
    }
    currentY -= ROW_HEIGHT;
  });

  return currentY - 8; // return Y position after table
}

@Injectable()
export class PdfBundleService {
  private readonly log = new Logger(PdfBundleService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  async build(employeeId: string, month: string): Promise<Uint8Array> {
    const [employee] = await this.db
      .select({ id: employees.id, fullName: employees.fullName })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    if (!employee) throw new Error(`Employee ${employeeId} not found`);

    const claims = await this.db
      .select()
      .from(reimbursementClaims)
      .where(
        and(eq(reimbursementClaims.employeeId, employeeId), eq(reimbursementClaims.month, month)),
      );

    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

    const cover = pdf.addPage([595, 842]);
    cover.drawText('Expense Proof Bundle', { x: 50, y: 780, size: 22, font: bold });
    cover.drawText(`${employee.fullName} — ${month}`, { x: 50, y: 748, size: 12, font });
    // amountIdr is numeric(14,2) → string from Drizzle. Cast at each read.
    const total = claims.reduce((s, c) => s + Number(c.amountIdr ?? 0), 0);
    cover.drawText(`Total: ${total.toLocaleString()}`, { x: 50, y: 720, size: 14, font: bold });
    cover.drawText(`${claims.length} claim(s)`, { x: 50, y: 700, size: 12, font });

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://hr.example.com';

    for (const claim of claims) {
      const page = pdf.addPage([595, 842]);
      page.drawText(`${claim.vendor ?? '(no vendor)'} — ${claim.claimDate ?? ''}`, {
        x: 50,
        y: 790,
        size: 14,
        font: bold,
      });
      page.drawText(`Amount: ${Number(claim.amountIdr).toLocaleString()} ${claim.currency}`, {
        x: 50,
        y: 768,
        size: 12,
        font,
      });
      page.drawText(`Category: ${claim.category}  ·  Status: ${claim.status}`, {
        x: 50,
        y: 748,
        size: 11,
        font,
        color: rgb(0.4, 0.4, 0.4),
      });

      // Query approval chain
      const approvalRows = await this.loadApprovalChain(claim.id);
      const tableStartY = 720;
      let nextY = tableStartY;
      if (approvalRows.length > 0) {
        nextY = drawApprovalChainTable(page, font, bold, approvalRows, tableStartY);
      }

      // Embed receipt images
      await this.embedReceiptImages(pdf, page, font, claim.id, nextY - 10);

      const qrUrl = `${appUrl}/reimbursement/${claim.id}`;
      const qrPng = await QRCode.toBuffer(qrUrl, { width: 80 });
      const qrImg = await pdf.embedPng(qrPng);
      page.drawImage(qrImg, { x: 495, y: 30, width: 70, height: 70 });
      page.drawText('Verify claim', { x: 497, y: 22, size: 8, font });
    }

    return pdf.save();
  }

  private async loadApprovalChain(claimId: string): Promise<ApprovalRow[]> {
    const [inst] = await this.db
      .select({ id: workflowInstances.id })
      .from(workflowInstances)
      .where(
        and(
          eq(workflowInstances.requestType, 'reimbursement'),
          eq(workflowInstances.subjectId, claimId),
        ),
      )
      .limit(1);
    if (!inst) return [];

    const decisions = await this.db
      .select()
      .from(workflowDecisions)
      .where(eq(workflowDecisions.instanceId, inst.id))
      .orderBy(asc(workflowDecisions.decidedAt));

    const approverIds = [...new Set(decisions.map((d) => d.resolvedApproverUserId))];
    if (approverIds.length === 0) return [];

    // Build a name map from user ids (batch lookup via separate queries to avoid dynamic inArray)
    const nameById = new Map<string, string>();
    for (const uid of approverIds) {
      const [u] = await this.db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(eq(users.id, uid))
        .limit(1);
      if (u) nameById.set(u.id, u.email);
    }
    // Override with full names from employees table where available
    for (const [userId, email] of nameById) {
      const [emp] = await this.db
        .select({ fullName: employees.fullName })
        .from(employees)
        .where(eq(employees.email, email))
        .limit(1);
      if (emp?.fullName) nameById.set(userId, emp.fullName);
    }

    return decisions.map((d) => ({
      stepOrder: d.stepOrder,
      approverName: nameById.get(d.resolvedApproverUserId) ?? d.resolvedApproverUserId.slice(0, 8),
      decision: d.decision,
      comment: d.comment ?? '',
      decidedAt: new Date(d.decidedAt),
    }));
  }

  private async embedReceiptImages(
    pdf: PDFDocument,
    page: PDFPage,
    font: PDFFont,
    claimId: string,
    startY: number,
  ): Promise<void> {
    const receipts = await this.db
      .select()
      .from(receiptFiles)
      .where(eq(receiptFiles.claimId, claimId));

    const supported = receipts.filter(
      (r) => r.contentType === 'image/jpeg' || r.contentType === 'image/png',
    );

    if (supported.length === 0) return;

    const s3Client = makeS3Client();
    const MAX_WIDTH = 200;
    const MAX_HEIGHT = 150;
    let currentPage = page;
    let currentY = startY;
    let imagesOnPage = 0;

    for (const receipt of supported) {
      try {
        const bytes = await fetchS3Bytes(s3Client, receipt.s3Bucket, receipt.s3Key);
        const embeddedImage = await (receipt.contentType === 'image/jpeg'
          ? pdf.embedJpg(bytes)
          : pdf.embedPng(bytes));

        // Resize to fit within MAX_WIDTH x MAX_HEIGHT maintaining aspect ratio
        const scale = Math.min(
          MAX_WIDTH / embeddedImage.width,
          MAX_HEIGHT / embeddedImage.height,
          1,
        );
        const drawWidth = embeddedImage.width * scale;
        const drawHeight = embeddedImage.height * scale;

        // If we need a new page (overflow)
        if (currentY - drawHeight < 80 || imagesOnPage >= 3) {
          currentPage = pdf.addPage([595, 842]);
          currentY = 780;
          imagesOnPage = 0;
        }

        currentPage.drawImage(embeddedImage, {
          x: 50,
          y: currentY - drawHeight,
          width: drawWidth,
          height: drawHeight,
        });
        currentPage.drawText(receipt.originalName, {
          x: 50,
          y: currentY - drawHeight - 10,
          size: 7,
          font,
          color: rgb(0.5, 0.5, 0.5),
        });
        currentY -= drawHeight + 20;
        imagesOnPage += 1;
      } catch (err) {
        this.log.warn(
          `[pdf] skipping receipt ${receipt.id} (${receipt.originalName}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
}
