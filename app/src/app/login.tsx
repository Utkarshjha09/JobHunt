import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, ErrorText, F, Field, Logo, MAX_WIDTH, Press, T, s, shadow } from "../components/ui";
import { getServerUrl, setServerUrl } from "../lib/api";
import { useAuth } from "../lib/auth";
import { GUEST_PREVIEW_ENABLED } from "../lib/guestPreview";

type Mode = "login" | "register";

export default function Login() {
  const { signIn, register, signInWithGoogle, continueAsGuest } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(getServerUrl); // session is loaded before this screen shows
  const [showServer, setShowServer] = useState(false);
  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isLogin = mode === "login";
  const ready = !!email.trim() && password.length >= (isLogin ? 1 : 8) && (isLogin || !!name.trim());

  async function run(kind: "email" | "google", fn: () => Promise<unknown>) {
    setBusy(kind);
    setError(null);
    try {
      await setServerUrl(server);
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const submit = () =>
    run("email", () => (isLogin ? signIn(email.trim(), password) : register(name.trim(), email.trim(), password)));

  function switchMode() {
    setMode(isLogin ? "register" : "login");
    setError(null);
  }

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, padding: 24, paddingTop: 20, width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" }}
          keyboardShouldPersistTaps="handled"
        >
          <Logo size={30} />

          <Text style={[s.h1, { fontSize: 28, lineHeight: 33, marginTop: 40 }]}>
            {isLogin ? "Welcome back" : "Create your account"}
          </Text>
          <Text style={[s.sub, { fontSize: 15, marginTop: 6, marginBottom: 28 }]}>
            {isLogin ? "Sign in to see what your agent did." : "Your agent applies while you sleep."}
          </Text>

          <Press
            onPress={() => run("google", signInWithGoogle)}
            disabled={!!busy}
            accessibilityLabel="Continue with Google"
            style={[s.btn, { backgroundColor: T.pure, borderWidth: 1, borderColor: T.divider }, shadow.hair]}
          >
            {busy === "google" ? (
              <ActivityIndicator color={T.ink} />
            ) : (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Ionicons name="logo-google" size={17} color={T.ink} />
                <Text style={[s.btnText, { color: T.ink }]}>Continue with Google</Text>
              </View>
            )}
          </Press>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 24 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: T.divider }} />
            <Text style={s.faint}>or with email</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: T.divider }} />
          </View>

          {!isLogin && <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />}
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="emailAddress"
          />
          <Field
            label="Password"
            hint={isLogin ? undefined : "At least 8 characters."}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete={isLogin ? "current-password" : "new-password"}
            textContentType={isLogin ? "password" : "newPassword"}
            onSubmitEditing={() => ready && !busy && submit()}
            returnKeyType="go"
          />
          {showServer && (
            <Field label="Server address" value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
          )}

          <ErrorText error={error} />

          <View style={{ marginTop: 4 }}>
            <Button title={isLogin ? "Sign in" : "Create account"} onPress={submit} busy={busy === "email"} disabled={!ready || !!busy} />
          </View>

          <Pressable onPress={switchMode} hitSlop={8} style={{ alignSelf: "center", marginTop: 20, paddingVertical: 4 }}>
            <Text style={[s.sub, { marginTop: 0 }]}>
              {isLogin ? "New here? " : "Already have an account? "}
              <Text style={{ fontFamily: F.semibold, color: T.cobalt }}>{isLogin ? "Create an account" : "Sign in"}</Text>
            </Text>
          </Pressable>

          {GUEST_PREVIEW_ENABLED && (
            <View style={{ marginTop: 18, gap: 6 }}>
              <Button title="Continue as guest" kind="secondary" onPress={continueAsGuest} disabled={!!busy} />
              <Text style={[s.faint, { textAlign: "center" }]}>Read-only preview with no account required.</Text>
            </View>
          )}

          <Pressable onPress={() => setShowServer(!showServer)} hitSlop={8} style={{ marginTop: "auto", paddingTop: 32, alignSelf: "center" }}>
            <Text style={s.faint} numberOfLines={1}>
              {server.replace(/^https?:\/\//, "")} · {showServer ? "Hide" : "Change server"}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
