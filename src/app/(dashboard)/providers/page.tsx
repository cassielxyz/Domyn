import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function ProvidersPlaceholderPage() {
  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader>
        <CardTitle>Provider Connections</CardTitle>
        <CardDescription>
          Connect GoDaddy, Namecheap, Name.com, Cloudflare, and Vercel securely.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        Provider adapters and credential management will be enabled in Phase 2.
      </CardContent>
    </Card>
  );
}
