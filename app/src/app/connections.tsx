import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import { Badge, Button, C, Card, ErrorText, Field, Row, Section, T, s } from "../components/ui";
import { api, type Platform } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ago } from "../lib/format";
import { useApi } from "../lib/useApi";

const GMAIL_RESULT: Record<string, string> = {
  connected: "Gmail connected. The agent will start reading your job mail on its next check.",
  cancelled: "Gmail wasn't connected: the Google sign-in was cancelled.",
  expired: "Gmail wasn't connected: the sign-in link expired. Try again.",
};

export default function Connections() {
  const { isGuest, signOut } = useAuth();
  const { data, error, refreshing, refresh, reload } = useApi<Platform[]>("/connections");
  const [editing, setEditing] = useState<string | null>(null);
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [gmailResult, setGmailResult] = useState<string | null>(null);

  const gmailOn = !!data?.find((p) => p.id === "gmail")?.connected;

  async function act(id: string, title: string, fn: () => Promise<unknown>) {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      Alert.alert(title, (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const connectGmail = () =>
    act("gmail", "Couldn't connect Gmail", async () => {
      const returnTo = Linking.createURL("connections");
      const { url } = await api<{ url: string }>("/oauth/google/start");
      // The server sends the browser back to shadow://connections?gmail=<status> when Google is done.
      const res = await WebBrowser.openAuthSessionAsync(url, returnTo);
      if (res.type === "success") {
        const status = Linking.parse(res.url).queryParams?.gmail;
        if (typeof status === "string") setGmailResult(status);
      }
      reload();
    });

  const track = (p: Platform) =>
    act(p.id, `Couldn't turn on ${p.name}`, async () => {
      await api(`/connections/${p.id}`, { body: { account: account.trim() || undefined } });
      setEditing(null);
      setAccount("");
      reload();
    });

  const disconnect = (p: Platform) =>
    act(p.id, `Couldn't turn off ${p.name}`, async () => {
      await api(`/connections/${p.id}`, { method: "DELETE" });
      reload();
    });

  const groups: [string, Platform["mode"]][] = [["Email account", "oauth"], ["Job search", "search"], ["Job portals (tracked from your mail)", "email"]];

  if (isGuest) {
    return (
      <ScrollView style={s.screen} contentContainerStyle={s.pad}>
        <Card>
          <Text style={s.title}>Sign in to connect your accounts</Text>
          <Text style={[s.sub, { marginTop: 6, marginBottom: 14 }]}>
            {"You're in guest preview, which can't save anything. Sign in to connect Gmail and turn on tracking for " +
              "LinkedIn, Naukri, Indeed, Internshala and the other portals."}
          </Text>
          <Button title="Sign in" onPress={() => void signOut()} />
        </Card>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      {gmailResult && (
        <Card style={{ backgroundColor: gmailResult === "connected" ? C.greenSoft : C.amberSoft }}>
          <Text style={s.body}>{GMAIL_RESULT[gmailResult] ?? `Gmail wasn't connected (${gmailResult}). Try again.`}</Text>
        </Card>
      )}
      <ErrorText error={error} />
      <Text style={s.sub}>
        {"LinkedIn, Naukri, Indeed and the other portals don't let apps sign in or apply for you, and they ban accounts that use bots. " +
          "So Shadow never asks for those passwords. Connect Gmail, and the agent reads those portals' emails to track your " +
          "applications, tests and interviews. It applies itself on company career pages."}
      </Text>

      {groups.map(([title, mode]) => (
        <Section key={mode} title={title}>
          {mode === "email" && data && !gmailOn ? (
            <Text style={[s.faint, { color: T.marigold, marginBottom: 10 }]}>
              Connect Gmail first. These are tracked from your mail, so nothing shows up until Gmail is on.
            </Text>
          ) : null}
          {data?.filter((p) => p.mode === mode).map((p) => (
            <Card key={p.id}>
              <Row style={{ justifyContent: "space-between" }}>
                <Text style={[s.title, { flex: 1 }]}>{p.name}</Text>
                <Badge label={p.connected ? "on" : "off"} tone={p.connected ? "interview" : "low"} />
              </Row>
              <Text style={s.sub}>{p.note}</Text>
              {p.account ? <Text style={s.faint}>{p.account}</Text> : null}
              {p.lastSyncAt ? <Text style={s.faint}>Last checked {ago(p.lastSyncAt)}</Text> : null}

              {editing === p.id ? (
                <View style={{ marginTop: 10 }}>
                  <Field label="Your profile link (optional)" value={account} onChangeText={setAccount} autoCapitalize="none" />
                  <Row>
                    <Button small title="Turn on" onPress={() => track(p)} busy={busy === p.id} />
                    <Button small kind="secondary" title="Cancel" onPress={() => setEditing(null)} />
                  </Row>
                </View>
              ) : (
                <Row style={{ marginTop: 10 }}>
                  {p.mode === "oauth" ? (
                    <Button small title={p.connected ? "Reconnect" : "Connect Gmail"} onPress={connectGmail} busy={busy === "gmail"} />
                  ) : !p.connected ? (
                    <Button small title="Turn on" busy={busy === p.id}
                      onPress={() => (p.mode === "email" ? setEditing(p.id) : track(p))} />
                  ) : null}
                  {p.connected && <Button small kind="danger" title="Turn off" onPress={() => disconnect(p)} busy={busy === p.id} />}
                </Row>
              )}
            </Card>
          ))}
        </Section>
      ))}
    </ScrollView>
  );
}
