import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function AutomationPlaceholderPage() {
  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader>
        <CardTitle>Automation Jobs</CardTitle>
        <CardDescription>
          Monitor state-driven workflows, nameserver approvals, propagation, and SSL checks.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        Automation job monitoring will be enabled in Phase 4.
      </CardContent>
    </Card>
  );
}
