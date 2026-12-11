import { Stack, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, ScrollView, Text } from "react-native";
import { Button, C, Card, ErrorText, Field, s } from "../../components/ui";
import { api, type Profile } from "../../lib/api";
import { pickAndParseResume } from "../../lib/resumeUpload";

export default function EditProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const [name, setName] = useState("");
  const [keywords, setKeywords] = useState("");
  const [latex, setLatex] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isNew) return;
    api<Profile[]>("/profiles").then((all) => {
      const p = all.find((x) => x.id === id);
      if (p) { setName(p.name); setKeywords(p.titleKeywords.join(", ")); setLatex(p.latex); }
    });
  }, [id, isNew]);

  async function upload() {
    setReading(true);
    setError(null);
    setNote(null);
    try {
      const r = await pickAndParseResume();
      if (!r) return;
      setLatex(r.latex);
      const first = r.profiles[0];
      if (first && !name.trim()) setName(first.name);
      if (first && !keywords.trim()) setKeywords(first.title_keywords.join(", "));
      setNote(r.latexGenerated
        ? `Read ${r.filename} and turned it into LaTeX below. Check it, then tap Save.`
        : `Loaded ${r.filename}. Check it, then tap Save.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    const body = { name: name.trim(), titleKeywords: keywords.split(",").map((k) => k.trim()).filter(Boolean), latex };
    try {
      if (isNew) await api("/profiles", { body });
      else await api(`/profiles/${id}`, { method: "PUT", body });
      router.back();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: isNew ? "New resume" : name }} />
      <Field label="Job profile" value={name} onChangeText={setName} placeholder="e.g. Data Analyst" />
      <Field label="Job titles it fits (comma separated)" value={keywords} onChangeText={setKeywords}
        placeholder="data analyst, business analyst, bi analyst, analytics intern"
        hint="The agent only considers roles whose title contains one of these." autoCapitalize="none" />
      <Card>
        <Text style={s.title}>Upload your resume</Text>
        <Text style={[s.sub, { marginTop: 4, marginBottom: 12 }]}>
          PDF, Word (.docx), LaTeX (.tex) or text. The AI turns it into LaTeX below so it can be tailored for each job.
        </Text>
        <Button title={reading ? "Reading your resume…" : "Choose file"} onPress={upload} busy={reading} kind="secondary" />
        {reading ? <Text style={[s.faint, { marginTop: 10 }]}>This takes 1–2 minutes. Keep this screen open.</Text> : null}
        {note ? <Text style={{ color: C.primary, marginTop: 10 }}>{note}</Text> : null}
      </Card>
      <Field label="LaTeX source (.tex)" value={latex} onChangeText={setLatex} multiline autoCapitalize="none" autoCorrect={false}
        style={{ minHeight: 320, fontFamily: "monospace", fontSize: 12 }}
        hint="Filled in by the upload above, or paste your own .tex from \documentclass to \end{document}." />
      <ErrorText error={error} />
      <Button title="Save" onPress={save} busy={busy} disabled={reading || !name.trim() || latex.length < 20} />
      {!isNew && (
        <>
          <Text style={{ height: 10 }} />
          <Button title="Delete" kind="danger" onPress={() => Alert.alert("Delete this resume?", undefined, [
            { text: "Cancel", style: "cancel" },
            { text: "Delete", style: "destructive", onPress: async () => { await api(`/profiles/${id}`, { method: "DELETE" }); router.back(); } },
          ])} />
        </>
      )}
    </ScrollView>
  );
}
