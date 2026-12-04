import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { callModelChat, extractJson, type ModelConfig } from './modelRouter';

export interface TailoredResume {
  fullName: string;
  contactLine: string;
  summary: string;
  skills: Array<{ category: string; items: string[] }>;
  experience: Array<{
    role: string;
    company: string;
    dates: string;
    bullets: string[];
  }>;
  projects: Array<{
    name: string;
    tech: string;
    bullets: string[];
  }>;
  education: Array<{
    school: string;
    degree: string;
    dates: string;
    details?: string;
  }>;
}

export interface GeneratedResumeResult {
  pdfPath: string;
  tailoredResume: TailoredResume;
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const width = font.widthOfTextAtSize(testLine, fontSize);
    if (width <= maxWidth) {
      currentLine = testLine;
    } else {
      if (currentLine) lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}

export async function generateTailoredResumePDF(params: {
  masterResume: string;
  jobDescription: string;
  jobTitle?: string;
  companyName?: string;
  modelConfig: ModelConfig;
  signal?: AbortSignal;
}): Promise<GeneratedResumeResult> {
  const { masterResume, jobDescription, jobTitle, companyName, modelConfig, signal } = params;

  const systemPrompt = `You are an expert technical resume writer.
Given the candidate's Master Resume/Profile and a target Job Description, produce a tailored, truthful, high-impact resume in strict JSON matching this schema:
{
  "fullName": "string",
  "contactLine": "email | phone | location | github/linkedin",
  "summary": "2-3 sentence tailored summary",
  "skills": [{ "category": "Languages", "items": ["TypeScript", "Python"] }],
  "experience": [{ "role": "string", "company": "string", "dates": "string", "bullets": ["action-oriented bullet"] }],
  "projects": [{ "name": "string", "tech": "string", "bullets": ["concise bullet"] }],
  "education": [{ "school": "string", "degree": "string", "dates": "string", "details": "optional GPA/coursework" }]
}
Rules:
- Never fabricate companies, degrees, or metrics not grounded in the Master Resume.
- Reorder and emphasize skills, projects, and experience bullets that match the Job Description keywords.
- Keep bullets concise (1-2 lines each) so the resume fits cleanly on 1 page.
- Return ONLY valid JSON.`;

  const userPrompt = [
    `TARGET ROLE: ${jobTitle || 'Software Engineering Role'}`,
    `TARGET COMPANY: ${companyName || 'Target Company'}`,
    ``,
    `=== MASTER RESUME / PROFILE ===`,
    masterResume,
    ``,
    `=== JOB DESCRIPTION ===`,
    jobDescription.slice(0, 5000),
  ].join('\n');

  const rawJson = await callModelChat(
    modelConfig,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { jsonMode: true, maxTokens: 2200, signal }
  );

  const tailored = extractJson<TailoredResume>(rawJson);

  // Compile PDF with pdf-lib
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const PAGE_WIDTH = 612; // US Letter
  const PAGE_HEIGHT = 792;
  const MARGIN = 44;
  const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

  let page: PDFPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
    }
  };

  const drawSectionHeader = (title: string) => {
    ensureSpace(24);
    y -= 8;
    page.drawText(title.toUpperCase(), {
      x: MARGIN,
      y,
      size: 10.5,
      font: fontBold,
      color: rgb(0.12, 0.16, 0.24),
    });
    y -= 4;
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE_WIDTH - MARGIN, y },
      thickness: 0.75,
      color: rgb(0.75, 0.78, 0.84),
    });
    y -= 12;
  };

  // Header: Name & Contact
  page.drawText(tailored.fullName || 'Candidate Name', {
    x: MARGIN,
    y,
    size: 18,
    font: fontBold,
    color: rgb(0.08, 0.09, 0.12),
  });
  y -= 16;

  if (tailored.contactLine) {
    const contactLines = wrapText(tailored.contactLine, fontRegular, 9, CONTENT_WIDTH);
    for (const line of contactLines) {
      page.drawText(line, {
        x: MARGIN,
        y,
        size: 9,
        font: fontRegular,
        color: rgb(0.32, 0.35, 0.4),
      });
      y -= 12;
    }
  }

  // Summary
  if (tailored.summary) {
    drawSectionHeader('Summary');
    const lines = wrapText(tailored.summary, fontRegular, 9.5, CONTENT_WIDTH);
    for (const line of lines) {
      ensureSpace(13);
      page.drawText(line, {
        x: MARGIN,
        y,
        size: 9.5,
        font: fontRegular,
        color: rgb(0.15, 0.15, 0.18),
      });
      y -= 12.5;
    }
  }

  // Education
  if (tailored.education?.length) {
    drawSectionHeader('Education');
    for (const edu of tailored.education) {
      ensureSpace(26);
      page.drawText(edu.school, {
        x: MARGIN,
        y,
        size: 10,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.12),
      });
      if (edu.dates) {
        const dateWidth = fontRegular.widthOfTextAtSize(edu.dates, 9);
        page.drawText(edu.dates, {
          x: PAGE_WIDTH - MARGIN - dateWidth,
          y,
          size: 9,
          font: fontRegular,
          color: rgb(0.35, 0.37, 0.42),
        });
      }
      y -= 12.5;
      const degreeText = edu.details ? `${edu.degree} — ${edu.details}` : edu.degree;
      const degLines = wrapText(degreeText, fontRegular, 9.2, CONTENT_WIDTH);
      for (const line of degLines) {
        ensureSpace(12);
        page.drawText(line, {
          x: MARGIN,
          y,
          size: 9.2,
          font: fontRegular,
          color: rgb(0.2, 0.22, 0.25),
        });
        y -= 12;
      }
      y -= 3;
    }
  }

  // Skills
  if (tailored.skills?.length) {
    drawSectionHeader('Technical Skills');
    for (const skillGroup of tailored.skills) {
      const rowText = `${skillGroup.category}: ${skillGroup.items.join(', ')}`;
      const lines = wrapText(rowText, fontRegular, 9.2, CONTENT_WIDTH);
      for (const line of lines) {
        ensureSpace(12);
        page.drawText(line, {
          x: MARGIN,
          y,
          size: 9.2,
          font: fontRegular,
          color: rgb(0.15, 0.15, 0.18),
        });
        y -= 12;
      }
    }
  }

  // Experience
  if (tailored.experience?.length) {
    drawSectionHeader('Experience');
    for (const exp of tailored.experience) {
      ensureSpace(28);
      const titleLine = `${exp.role} — ${exp.company}`;
      page.drawText(titleLine, {
        x: MARGIN,
        y,
        size: 10,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.12),
      });
      if (exp.dates) {
        const dateWidth = fontRegular.widthOfTextAtSize(exp.dates, 9);
        page.drawText(exp.dates, {
          x: PAGE_WIDTH - MARGIN - dateWidth,
          y,
          size: 9,
          font: fontRegular,
          color: rgb(0.35, 0.37, 0.42),
        });
      }
      y -= 13;

      for (const bullet of exp.bullets || []) {
        const lines = wrapText(`• ${bullet}`, fontRegular, 9.2, CONTENT_WIDTH - 8);
        for (let i = 0; i < lines.length; i++) {
          ensureSpace(12);
          page.drawText(lines[i], {
            x: MARGIN + (i === 0 ? 4 : 11),
            y,
            size: 9.2,
            font: fontRegular,
            color: rgb(0.16, 0.16, 0.2),
          });
          y -= 11.8;
        }
      }
      y -= 4;
    }
  }

  // Projects
  if (tailored.projects?.length) {
    drawSectionHeader('Projects');
    for (const proj of tailored.projects) {
      ensureSpace(26);
      const header = proj.tech ? `${proj.name} (${proj.tech})` : proj.name;
      page.drawText(header, {
        x: MARGIN,
        y,
        size: 9.8,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.12),
      });
      y -= 12.5;

      for (const bullet of proj.bullets || []) {
        const lines = wrapText(`• ${bullet}`, fontRegular, 9.2, CONTENT_WIDTH - 8);
        for (let i = 0; i < lines.length; i++) {
          ensureSpace(12);
          page.drawText(lines[i], {
            x: MARGIN + (i === 0 ? 4 : 11),
            y,
            size: 9.2,
            font: fontRegular,
            color: rgb(0.16, 0.16, 0.2),
          });
          y -= 11.8;
        }
      }
      y -= 3;
    }
  }

  const outDir = path.join(os.tmpdir(), 'agentbrowser-resumes');
  await fs.mkdir(outDir, { recursive: true });
  const safeSlug = (companyName || 'tailored').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const pdfPath = path.join(outDir, `Resume_${safeSlug}_${Date.now()}.pdf`);
  const pdfBytes = await pdfDoc.save();
  await fs.writeFile(pdfPath, pdfBytes);

  return { pdfPath, tailoredResume: tailored };
}
