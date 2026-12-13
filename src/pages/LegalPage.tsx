import { LegalFooter } from '../components/LegalFooter';

type LegalDocument = 'privacy' | 'terms';

const documents = {
  privacy: {
    title: 'Privacy Policy',
    sections: [
      ['Data we process', 'PulseFlow AI processes your Google account ID and profile details for sign-in. Workspace data can include imported lead lists and contact information, sender accounts, campaigns, exclusions, and conversation records.'],
      ['Gmail access', 'If you authorize Gmail access, PulseFlow AI uses it to identify your sender account, retrieve inbox messages and replies, and send messages you initiate or configure. The app keeps Gmail access tokens for interactive features in browser memory and passes them to the backend for authorized Gmail API requests. If you enable background sending, Railway stores an encrypted Google refresh token to send your queued campaigns while the browser is closed. You can disconnect background sending from Accounts.'],
      ['Google API Limited Use', 'PulseFlow AI’s use and transfer of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements. We use Google user data to provide the Gmail features described here. We do not sell Google user data or use it for advertising.'],
      ['Storage and service providers', 'Firebase handles sign-in. Workspace records are stored in Firebase or in PostgreSQL on Railway, depending on the deployment. Vercel serves the web app and Railway runs the API and stores linked WhatsApp session credentials. The browser can cache lead data locally. If you use Gemini features, the content needed for the requested task, such as lead details or relevant message text, is sent to Google Gemini to generate suggestions or classify replies.'],
      ['Controls and data removal', 'You can revoke Google access from your Google Account and unlink WhatsApp from Linked Devices on your phone. Revoking access stops future access through that connection. Existing workspace records may remain until deleted. For access, correction, or deletion requests, contact the PulseFlow AI administrator who provided your workspace access.'],
    ],
  },
  terms: {
    title: 'Terms of Service',
    sections: [
      ['Using PulseFlow AI', 'PulseFlow AI helps manage leads, outreach campaigns, and replies through connected accounts. Connect only accounts that you own or are authorized to use. Keep your account credentials secure.'],
      ['Outreach and imported data', 'Import only information that you may lawfully use. You are responsible for obtaining consent where required, honoring opt-outs, and following applicable privacy and anti-spam laws and the terms of your email and messaging providers. Do not use the service for phishing, impersonation, harassment, or unsolicited bulk messaging.'],
      ['Campaigns and AI output', 'Review recipients, message content, and automation settings before starting a campaign. AI-generated drafts and classifications can be inaccurate. You are responsible for what your connected accounts send.'],
      ['Availability and account controls', 'Features depend on third-party platforms and can be interrupted by outages, quotas, or account restrictions. You can stop using the service and revoke access through your connected providers.'],
      ['Questions', 'For questions about these terms or your workspace, contact the PulseFlow AI administrator who provided your access.'],
    ],
  },
} satisfies Record<LegalDocument, { title: string; sections: string[][] }>;

export function LegalPage({ document }: { document: LegalDocument }) {
  const { title, sections } = documents[document];

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-zinc-900">
      <main className="mx-auto max-w-3xl px-5 py-10 sm:py-16">
        <a href="/" className="text-sm font-semibold underline underline-offset-4">Back to PulseFlow AI</a>
        <article className="mt-6 rounded-3xl border border-zinc-200 bg-white p-6 sm:p-10">
          <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
          {sections.map(([heading, body]) => (
            <section key={heading} className="mt-7">
              <h2 className="text-lg font-semibold">{heading}</h2>
              <p className="mt-2 text-sm leading-7 text-zinc-700">{body}</p>
              {heading === 'Google API Limited Use' && (
                <a className="mt-2 inline-block text-sm underline underline-offset-4" href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>
              )}
            </section>
          ))}
        </article>
      </main>
      <LegalFooter />
    </div>
  );
}
