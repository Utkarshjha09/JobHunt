import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { api, waitForTask } from "./api";

export type ParsedResume = {
  filename: string;
  candidate: Record<string, string>;
  answers: Record<string, string>;
  skills: string[];
  profiles: { name: string; title_keywords: string[] }[];
  summary: string;
  latex: string;
  latexGenerated: boolean;
};

/** Lets the user pick a resume file, sends it to the server and waits for the AI to read it.
 *  Returns null if the user closed the picker. */
export async function pickAndParseResume(): Promise<ParsedResume | null> {
  const pick = await DocumentPicker.getDocumentAsync({
    type: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "application/x-tex", "*/*"],
    copyToCacheDirectory: true,
  });
  if (pick.canceled) return null;
  const asset = pick.assets[0];
  if (!/\.(pdf|docx|tex|txt)$/i.test(asset.name)) throw new Error("Pick a PDF, Word (.docx), LaTeX (.tex) or text file.");
  if ((asset.size ?? 0) > 10 * 1024 * 1024) throw new Error("That file is over 10 MB.");
  const data = await new File(asset.uri).base64();
  const task = await api<{ id: string }>("/resume/upload", { body: { filename: asset.name, mimeType: asset.mimeType, data } });
  return waitForTask<ParsedResume>(task.id, 300_000);
}
