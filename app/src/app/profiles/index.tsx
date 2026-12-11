import { router } from "expo-router";
import { RefreshControl, ScrollView, Text } from "react-native";
import { Button, Card, Empty, ErrorText, s } from "../../components/ui";
import type { Profile } from "../../lib/api";
import { useApi } from "../../lib/useApi";

export default function Profiles() {
  const { data, error, refreshing, refresh } = useApi<Profile[]>("/profiles");
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <Text style={[s.sub, { marginBottom: 12 }]}>
        One resume per job profile (Product Analyst, Data Analyst, SDE, IT Intern…). The agent picks the best one for each role and tailors it.
      </Text>
      <Button title="+ Add a resume" onPress={() => router.push("/profiles/new")} />
      <ErrorText error={error} />
      <Text style={{ height: 12 }} />
      {data?.length === 0 && <Empty text="Add a resume so the agent knows what to match and apply for." />}
      {data?.map((p) => (
        <Card key={p.id} onPress={() => router.push(`/profiles/${p.id}`)}>
          <Text style={s.title}>{p.name}</Text>
          <Text style={s.sub} numberOfLines={1}>Matches: {p.titleKeywords.join(", ") || "—"}</Text>
        </Card>
      ))}
    </ScrollView>
  );
}
