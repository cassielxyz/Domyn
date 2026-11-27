import { getAuthenticatedContext } from "@/lib/auth/session";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default async function SettingsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-tight">Workspace & Security</h1>
        <p className="text-sm text-muted-foreground">
          Review active workspace permissions, session security, and credential vault configuration.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="border-border bg-card shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold">Active Workspace</CardTitle>
            <CardDescription>{ctx.workspace.slug}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Workspace Name</span>
              <span className="font-medium">{ctx.workspace.name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Your Role</span>
              <Badge variant="outline" className="capitalize">
                {ctx.role}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold">Credential Vault</CardTitle>
            <CardDescription>OWASP ASVS v5.0 L2/L3 envelope encryption</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Cipher Suite</span>
              <span className="font-mono text-xs">AES-256-GCM + HKDF-SHA256</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Client Credential Exposure</span>
              <span className="font-medium">Blocked (Server-Only)</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
