import { router } from "expo-router";
import { RefreshControl, ScrollView, Text } from "react-native";
import { Badge, Button, Card, Empty, ErrorText, Row, s } from "../../components/ui";
import type { CoverLetter } from "../../lib/api";
import { useApi } from "../../lib/useApi";

export default function CoverLetters() {
  const { data, error, refreshing, refresh } = useApi<CoverLetter[]>("/cover-letters");
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <Text style={[s.sub, { marginBottom: 12 }]}>
        The default letter (★) is used when you or the agent email HR. Placeholders {"{{company}}"}, {"{{role}}"}, {"{{hr_name}}"} and {"{{my_name}}"} are filled in for each job.
      </Text>
      <Button title="+ New cover letter" onPress={() => router.push("/cover-letters/new")} />
      <ErrorText error={error} />
      <Text style={{ height: 12 }} />
      {data?.length === 0 && <Empty text="No cover letters yet." />}
      {data?.map((l) => (
        <Card key={l.id} onPress={() => router.push(`/cover-letters/${l.id}`)}>
          <Row style={{ justifyContent: "space-between" }}>
            <Text style={[s.title, { flex: 1 }]}>{l.isDefault ? "★ " : ""}{l.name}</Text>
            <Badge label={l.audience === "hr" ? "to HR" : "to company"} tone="low" />
          </Row>
          <Text style={s.sub} numberOfLines={2}>{l.body}</Text>
        </Card>
      ))}
    </ScrollView>
  );
}
