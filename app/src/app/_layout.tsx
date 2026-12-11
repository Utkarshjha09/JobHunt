import { BricolageGrotesque_600SemiBold, BricolageGrotesque_700Bold } from "@expo-google-fonts/bricolage-grotesque";
import { SourceSans3_400Regular, SourceSans3_500Medium, SourceSans3_600SemiBold, SourceSans3_700Bold } from "@expo-google-fonts/source-sans-3";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { F, Logo, T } from "../components/ui";
import { AuthProvider, useAuth } from "../lib/auth";
import { listenForTaps, registerForPush } from "../lib/push";

function Nav({ fontsReady }: { fontsReady: boolean }) {
  const { ready, user, isGuest } = useAuth();

  useEffect(() => {
    if (!user || isGuest) return;
    void registerForPush();
  }, [user, isGuest]);

  useEffect(() => {
    if (!ready || !fontsReady || !user?.onboarded || isGuest) return;
    return listenForTaps();
  }, [ready, fontsReady, user?.onboarded, isGuest]);

  if (!ready || !fontsReady) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: T.canvas }}>
        <Logo size={44} />
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerTintColor: T.ink,
        headerShadowVisible: false,
        headerStyle: { backgroundColor: T.canvas },
        headerTitleStyle: { fontFamily: F.displayBold, fontSize: 18, color: T.ink },
        headerBackButtonDisplayMode: "minimal",
        contentStyle: { backgroundColor: T.canvas },
        animation: "default", // the platform's own push; never rebuilt in JS
      }}
    >
      <Stack.Protected guard={!!user && !user.onboarded}>
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!!user && user.onboarded}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: "fade" }} />
        <Stack.Screen name="company/[id]" options={{ title: "" }} />
        <Stack.Screen name="job/[id]" options={{ title: "" }} />
        <Stack.Screen name="compose" options={{ title: "Email HR", presentation: "modal" }} />
        <Stack.Screen name="cover-letters/index" options={{ title: "Cover letters" }} />
        <Stack.Screen name="cover-letters/[id]" options={{ title: "Cover letter" }} />
        <Stack.Screen name="profiles/index" options={{ title: "Resumes" }} />
        <Stack.Screen name="profiles/[id]" options={{ title: "Resume" }} />
        <Stack.Screen name="connections" options={{ title: "Connected apps" }} />
        <Stack.Screen name="settings" options={{ title: "Settings" }} />
        <Stack.Screen name="notifications" options={{ title: "Notifications" }} />
      </Stack.Protected>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    BricolageGrotesque_600SemiBold,
    BricolageGrotesque_700Bold,
    SourceSans3_400Regular,
    SourceSans3_500Medium,
    SourceSans3_600SemiBold,
    SourceSans3_700Bold,
  });
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AuthProvider>
        <StatusBar style="dark" />
        {/* If the fonts fail to load, carry on with system fonts rather than hang. */}
        <Nav fontsReady={fontsLoaded || !!fontError} />
      </AuthProvider>
    </GestureHandlerRootView>
  );
}
