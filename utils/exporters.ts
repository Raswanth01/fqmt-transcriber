import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  BorderStyle,
} from "docx";
import { saveAs } from "file-saver";
import { TranscriptionSegment } from "../types";

export const exportAsDOCX = async (
  segments: TranscriptionSegment[],
  filename: string
): Promise<void> => {
  const docChildren: Paragraph[] = [
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: "FESTEMBER ZINE — INTERVIEW TRANSCRIPT",
          bold: true,
          size: 30, // 15pt
          color: "000000",
          font: "Times New Roman",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 320 },
      border: {
        bottom: {
          color: "000000",
          space: 8,
          style: BorderStyle.SINGLE,
          size: 12,
        },
      },
      children: [
        new TextRun({
          text: "Festember Quality Management Team (FQMT)",
          size: 20, // 10pt
          color: "000000",
          font: "Times New Roman",
        }),
      ],
    }),
  ];

  // Group segments by Question and merge consecutive turns from the same speaker
  const groupedByQuestion: {
    question: string;
    turns: { speaker: string; text: string }[];
  }[] = [];

  segments.forEach((seg) => {
    const text = (seg.text || "").trim();
    if (!text) return;

    const questionTitle = (seg.question || "General").trim();
    const speakerName = (seg.speaker || "Speaker").trim();

    let currentGroup = groupedByQuestion[groupedByQuestion.length - 1];
    if (!currentGroup || currentGroup.question !== questionTitle) {
      currentGroup = { question: questionTitle, turns: [] };
      groupedByQuestion.push(currentGroup);
    }

    const lastTurn = currentGroup.turns[currentGroup.turns.length - 1];
    if (lastTurn && lastTurn.speaker.toLowerCase() === speakerName.toLowerCase()) {
      lastTurn.text += " " + text;
    } else {
      currentGroup.turns.push({ speaker: speakerName, text });
    }
  });

  groupedByQuestion.forEach((group, qIndex) => {
    const isIntro = group.question.toLowerCase().includes("intro") || group.question.toLowerCase().includes("general");
    const headingText = isIntro ? group.question : `Q${qIndex + 1}. ${group.question}`;

    docChildren.push(
      new Paragraph({
        spacing: { before: qIndex === 0 ? 120 : 340, after: 140 },
        keepNext: true,
        children: [
          new TextRun({
            text: headingText,
            bold: true,
            size: 25, // 12.5pt
            color: "000000",
            font: "Times New Roman",
          }),
        ],
      })
    );

    group.turns.forEach((turn) => {
      docChildren.push(
        new Paragraph({
          spacing: { after: 160, line: 276 }, // 1.15 line spacing
          children: [
            new TextRun({
              text: `${turn.speaker}: `,
              bold: true,
              size: 22, // 11pt
              color: "000000",
              font: "Times New Roman",
            }),
            new TextRun({
              text: turn.text,
              size: 22, // 11pt
              color: "000000",
              font: "Times New Roman",
            }),
          ],
        })
      );
    });
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1134, // 0.79 in / 2cm
              right: 1134,
              bottom: 1134,
              left: 1134,
            },
          },
        },
        children: docChildren,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, filename);
};