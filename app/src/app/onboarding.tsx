import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Badge, Button, C, Card, ErrorText, Field, Row, Section, s } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { pickAndParseResume, type ParsedResume as Parsed } from "../lib/resumeUpload";

const PROVIDERS = [
  { id: "openrouter", label: "OpenRouter", model: "anthropic/claude-sonnet-5.5", hint: "One key for Claude, GPT and Gemini models — openrouter.ai/keys" },
  { id: "anthropic", label: "Claude", model: "claude-opus-5-5", hint: "console.anthropic.com → API keys" },
  { id: "openai", label: "ChatGPT", model: "", hint: "platform.openai.com → API keys" },
  { id: "gemini", label: "Gemini", model: "gemini-3.5-flash", hint: "aistudio.google.com → Get API key" },
];

const DETAIL_FIELDS: [string, string][] = [
  ["first_name", "First name"], ["last_name", "Last name"], ["phone", "Phone"], ["location", "City"],
  ["linkedin", "LinkedIn"], ["github", "GitHub"], ["portfolio", "Portfolio"], ["current_company", "Current company / college"],
  ["years_experience", "Years of experience"],
];

const STEPS = ["AI", "Resume", "Review", "Gmail"];

export default function Onboarding() {
  const { user, finishOnboarding, signOut } = useAuth();
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // null = still checking whether the server provides the AI (then the AI step is skipped)
  const [sharedAi, setSharedAi] = useState<boolean | null>(null);

  useEffect(() => {
    api<{ sharedAi?: boolean; hasLlmKey?: boolean }>("/settings")
      .then((st) => {
        const skip = !!st.sharedAi || !!st.hasLlmKey;
        setSharedAi(skip);
        if (skip) setStep((cur) => (cur === 0 ? 1 : cur));
      })
      .catch(() => setSharedAi(false));
  }, []);
  const firstStep = sharedAi ? 1 : 0;

  // step 0
  const [provider, setProvider] = useState(PROVIDERS[0]);
  const [model, setModel] = useState(PROVIDERS[0].model);
  const [key, setKey] = useState("");

  // steps 1–2
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [details, setDetails] = useState<Record<string, string>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [profiles, setProfiles] = useState<{ name: string; keywords: string; on: boolean }[]>([]);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const saveAi = () =>
    run("ai", async () => {
      await api("/settings", { method: "PUT", body: { llmProvider: provider.id, llmModel: model.trim(), llmApiKey: key.trim() } });
      setStep(1);
    });

  const upload = () =>
    run("upload", async () => {
      const result = await pickAndParseResume();
      if (!result) return;
      setParsed(result);
      setDetails(result.candidate);
      setAnswers(result.answers);
      setProfiles(result.profiles.map((p) => ({ name: p.name, keywords: p.title_keywords.join(", "), on: true })));
      setStep(2);
    });

  const saveReview = () =>
    run("review", async () => {
      const current = await api<{ candidate: Record<string, unknown> }>("/settings");
      await api("/settings", {
        method: "PUT",
        body: { candidate: { ...current.candidate, ...details, answers, skills: parsed?.skills ?? [] } },
      });
      for (const p of profiles.filter((x) => x.on && x.name.trim())) {
        await api("/profiles", {
          body: { name: p.name.trim(), titleKeywords: p.keywords.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean), latex: parsed!.latex },
        });
      }
      setStep(3);
    });

  const connectGmail = () =>
    run("gmail", async () => {
      const { url } = await api<{ url: string }>("/oauth/google/start");
      await WebBrowser.openAuthSessionAsync(url, "shadow://connections");
    });

  const done = () => run("done", finishOnboarding);

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
          <Row style={{ gap: 6, marginBottom: 24 }}>
            {STEPS.map((label, i) => i < firstStep ? null : (
              <View key={label} style={{ flex: 1 }}>
                <View style={{ height: 3, borderRadius: 2, backgroundColor: i <= step ? C.primary : C.line }} />
                <Text style={[s.faint, { marginTop: 6, color: i === step ? C.text : C.faint }]}>{label}</Text>
              </View>
            ))}
          </Row>

          {step === 0 && sharedAi === null && <ActivityIndicator color={C.primary} style={{ marginTop: 40 }} />}

          {step === 0 && sharedAi === false && (
            <>
              <Text style={s.h1}>Choose your AI</Text>
              <Text style={[s.sub, { marginTop: 6, marginBottom: 20 }]}>
                It reads your resume, matches jobs and writes cover letters. You pay your provider directly; the key is stored encrypted.
              </Text>
              <Row style={{ flexWrap: "wrap", marginBottom: 16 }}>
                {PROVIDERS.map((p) => (
                  <Pressable key={p.id} onPress={() => { setProvider(p); setModel(p.model); }}>
                    <Badge label={p.label} tone={provider.id === p.id ? "applied" : "low"} />
                  </Pressable>
                ))}
              </Row>
              <Field label="Model" value={model} onChangeText={setModel} autoCapitalize="none" placeholder="Model name" />
              <Field label="API key" value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" hint={provider.hint} />
              <ErrorText error={error} />
              <Button title="Continue" onPress={saveAi} busy={busy === "ai"} disabled={key.trim().length < 10 || !model.trim()} />
            </>
          )}

          {step === 1 && (
            <>
              <Text style={s.h1}>Upload your resume</Text>
              <Text style={[s.sub, { marginTop: 6, marginBottom: 20 }]}>
                {"PDF, Word or LaTeX. We'll fill your application details and answers to common screening questions from it, and suggest the job profiles it fits. You check everything next."}
              </Text>
              <ErrorText error={error} />
              <Button title={busy === "upload" ? "Reading your resume…" : "Choose file"} onPress={upload} busy={busy === "upload"} />
              {busy === "upload" ? <Text style={[s.faint, { marginTop: 10 }]}>This takes 1–2 minutes. You can keep this screen open.</Text> : null}
              <Pressable onPress={() => setStep(3)} style={{ marginTop: 18, alignItems: "center" }}>
                <Text style={{ color: C.sub }}>Skip, I&apos;ll fill it in later</Text>
              </Pressable>
            </>
          )}

          {step === 2 && parsed && (
            <>
              <Text style={s.h1}>Check your details</Text>
              <Text style={[s.sub, { marginTop: 6 }]}>{`From ${parsed.filename}. Empty fields weren't in your resume. Fill in what you can.`}</Text>

              <Section title="Details for application forms">
                {DETAIL_FIELDS.map(([k, label]) => (
                  <Field key={k} label={label} value={details[k] ?? ""} onChangeText={(v) => setDetails({ ...details, [k]: v })}
                    autoCapitalize={k.includes("name") ? "words" : "none"} />
                ))}
              </Section>

              <Section title="Screening answers">
                <Text style={[s.faint, { marginBottom: 10 }]}>Used when a form asks these. Salary and notice period are never guessed.</Text>
                {Object.keys(answers).map((q) => (
                  <Field key={q} label={q} value={answers[q]} onChangeText={(v) => setAnswers({ ...answers, [q]: v })}
                    multiline={q.startsWith("Tell") || q.startsWith("Why")} />
                ))}
              </Section>

              <Section title="Job profiles to search for">
                {profiles.map((p, i) => (
                  <Card key={i}>
                    <Row style={{ justifyContent: "space-between" }}>
                      <Text style={[s.title, { flex: 1 }]}>{p.name}</Text>
                      <Switch value={p.on} onValueChange={(on) => setProfiles(profiles.map((x, j) => (j === i ? { ...x, on } : x)))} />
                    </Row>
                    {p.on && (
                      <Field label="Job titles it matches" value={p.keywords} autoCapitalize="none"
                        onChangeText={(keywords) => setProfiles(profiles.map((x, j) => (j === i ? { ...x, keywords } : x)))} />
                    )}
                  </Card>
                ))}
                {parsed.latexGenerated ? (
                  <Text style={s.faint}>
                    We turned your file into a LaTeX resume so it can be tailored for each job. Check it under More → Resumes, or replace it with your own .tex.
                  </Text>
                ) : null}
              </Section>

              <ErrorText error={error} />
              <View style={{ marginTop: 16 }}>
                <Button title="Save and continue" onPress={saveReview} busy={busy === "review"} />
              </View>
            </>
          )}

          {step === 3 && (
            <>
              <Text style={s.h1}>Connect Gmail</Text>
              <Text style={[s.sub, { marginTop: 6, marginBottom: 20 }]}>
                So Shadow can count mail to and from HR, spot interviews, tests and classes for your schedule, and send cover letters for you.
              </Text>
              <ErrorText error={error} />
              <Button title="Connect Gmail" onPress={connectGmail} busy={busy === "gmail"} />
              <View style={{ height: 12 }} />
              <Button title="Finish" kind="secondary" onPress={done} busy={busy === "done"} />
              <Text style={[s.faint, { marginTop: 10, textAlign: "center" }]}>You can connect Gmail later from Profile → Connected apps.</Text>
            </>
          )}

          <Pressable onPress={signOut} style={{ marginTop: 36, alignItems: "center" }}>
            <Text style={s.faint}>Signed in as {user?.email} · Sign out</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
