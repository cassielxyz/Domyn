import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function AuditPlaceholderPage() {
  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader>
        <CardTitle>Audit Log</CardTitle>
        <CardDescription>
          Immutable log of authentication, authorization, provider, and DNS operations.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        Full audit filtering and export will be enabled in Phase 7.
      </CardContent>
    </Card>
  );
}
