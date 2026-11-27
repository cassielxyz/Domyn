import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function DomainsPlaceholderPage() {
  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader>
        <CardTitle>Unified Domain Manager</CardTitle>
        <CardDescription>
          Discover, deduplicate, inspect, and automate domains across connected providers.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        Domain discovery and management will be enabled in Phase 3.
      </CardContent>
    </Card>
  );
}
