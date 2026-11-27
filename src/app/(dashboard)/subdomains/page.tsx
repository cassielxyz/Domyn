import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function SubdomainsPlaceholderPage() {
  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader>
        <CardTitle>Subdomain Manager</CardTitle>
        <CardDescription>
          Create and map subdomains to Vercel projects with automated Cloudflare DNS.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        Subdomain management will be enabled in Phase 6.
      </CardContent>
    </Card>
  );
}
