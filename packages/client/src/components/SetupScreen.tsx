import { useState } from 'react';
import type { ModelAuth } from '@theater/protocol';
import { button, color } from '../ui/theme.ts';

interface Props {
  onSave: (auth: ModelAuth) => Promise<void>;
  /** Why the user is here again, when saved credentials could not be read. */
  problem?: string;
  /** Present when credentials already work: changing them can be abandoned. */
  onCancel?: () => void;
}

type Kind = ModelAuth['kind'];

const KIND_LABEL: Record<Kind, string> = { api_key: 'API key', bedrock: 'Amazon Bedrock', vertex: 'Google Vertex' };

const field = { width: '100%', padding: '8px 10px', background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, fontSize: 13, marginTop: 6 } as const;

/** First-run credentials. Consumer claude.ai login is not offered: third-party apps may not use it. */
export function SetupScreen({ onSave, problem, onCancel }: Props) {
  const [kind, setKind] = useState<Kind>('api_key');
  const [apiKey, setApiKey] = useState('');
  const [region, setRegion] = useState('');
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const auth = (): ModelAuth => {
    switch (kind) {
      case 'api_key': return { kind, apiKey: apiKey.trim() };
      case 'bedrock': return { kind, region: region.trim() };
      case 'vertex': return { kind, projectId: projectId.trim(), region: region.trim() };
    }
  };

  const submit = async () => {
    setError(null);
    try {
      await onSave(auth());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: color.bg }}>
      <form
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
        style={{ width: 420, background: color.panel, border: `1px solid ${color.border}`, borderRadius: 12, padding: 28 }}
      >
        <h1 style={{ fontSize: 18, marginBottom: 6 }}>Connect a Claude model</h1>
        {problem && <p role="alert" style={{ fontSize: 12, color: color.warn, marginBottom: 10 }}>{problem}</p>}
        <p style={{ fontSize: 12, color: color.muted, marginBottom: 18 }}>
          Credentials are encrypted with your OS keychain and never shown to the app window again.
        </p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          {(['api_key', 'bedrock', 'vertex'] as const).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} style={button(color.accent, kind === k)}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        {kind === 'api_key' && (
          <label style={{ fontSize: 12 }}>Anthropic API key
            <input aria-label="API key" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} style={field} />
          </label>
        )}
        {kind === 'vertex' && (
          <label style={{ fontSize: 12 }}>GCP project id
            <input aria-label="Project id" value={projectId} onChange={(e) => setProjectId(e.target.value)} style={field} />
          </label>
        )}
        {kind !== 'api_key' && (
          <label style={{ fontSize: 12, display: 'block', marginTop: 12 }}>Region
            <input aria-label="Region" value={region} onChange={(e) => setRegion(e.target.value)} style={field} />
          </label>
        )}
        {kind !== 'api_key' && (
          <p style={{ fontSize: 11, color: color.muted, marginTop: 8 }}>
            Uses the cloud credentials already configured on this machine (AWS profile or gcloud application-default login).
          </p>
        )}
        {error && <p role="alert" style={{ color: color.error, fontSize: 12, marginTop: 12 }}>{error}</p>}
        <button type="submit" style={{ ...button(color.accent, true), marginTop: 18, width: '100%', padding: 10 }}>Save</button>
        {onCancel && (
          <button type="button" onClick={onCancel} style={{ ...button(color.muted), marginTop: 8, width: '100%', padding: 10 }}>Cancel</button>
        )}
      </form>
    </div>
  );
}
