import type { TemplateConfig, TemplateLayout } from '@certichain/shared';
import { PAGE_SIZE } from '@certichain/shared';
import { DesignedLayout, type DesignInputs } from './DesignedLayout';
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';

export interface CertificateView {
  code: string;
  recipientName: string;
  title: string;
  description: string | null;
  grade: string | null;
  issueDate: string; // formatted
  expiryDate: string | null; // formatted
  institutionName: string;
  institutionLogo: { data: Buffer; format: 'png' | 'jpg' } | null;
  verifyUrl: string;
  qrDataUrl: string;
  layout: TemplateLayout;
  config: TemplateConfig;
  /** Custom designer layout (layout === CUSTOM) */
  designed?: DesignInputs | null;
  /** Marks template previews so they can never be mistaken for a real certificate. */
  preview?: boolean;
  /** Sandbox institution: the document is labelled an unverified test record. */
  demo?: boolean;
  /** Name of the test network the certificate is anchored on; null on a production network. */
  testNetwork?: string | null;
}

const INK = '#1f2937';
const MUTED = '#6b7280';
const HAIRLINE = '#e5e7eb';

const base = StyleSheet.create({
  page: { width: '100%', height: '100%', backgroundColor: '#ffffff', color: INK },
  small: { fontSize: 8, color: MUTED },
  label: { fontSize: 7, color: MUTED, letterSpacing: 1.2, textTransform: 'uppercase' },
  value: { fontSize: 10, color: INK, marginTop: 2 },
  demoBanner: {
    position: 'absolute',
    bottom: 14,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: 9,
    color: '#b91c1c',
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.6,
  },
  networkBanner: {
    position: 'absolute',
    top: 10,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: 8,
    color: '#92400e',
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.6,
  },
  previewBand: {
    position: 'absolute',
    top: 260,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: 64,
    color: '#ef4444',
    opacity: 0.12,
    fontFamily: 'Helvetica-Bold',
    transform: 'rotate(-18deg)',
  },
});

function Signatures({ view, align }: { view: CertificateView; align: 'center' | 'left' }) {
  if (view.config.signatories.length === 0) return null;
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 28,
        justifyContent: align === 'center' ? 'center' : 'flex-start',
      }}
    >
      {view.config.signatories.map((s) => (
        <View key={`${s.name}-${s.title}`} style={{ width: 150 }}>
          <View style={{ borderBottomWidth: 0.75, borderBottomColor: INK, height: 26 }} />
          <Text
            style={{ fontSize: 9.5, marginTop: 5, fontFamily: 'Helvetica-Bold', textAlign: align }}
          >
            {s.name}
          </Text>
          <Text style={{ ...base.small, textAlign: align }}>{s.title}</Text>
        </View>
      ))}
    </View>
  );
}

function Verification({ view, size = 66 }: { view: CertificateView; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Image src={view.qrDataUrl} style={{ width: size, height: size }} />
      <View>
        <Text style={base.label}>Certificate ID</Text>
        <Text style={{ fontSize: 9.5, fontFamily: 'Courier-Bold', marginTop: 2 }}>{view.code}</Text>
        <Text style={{ ...base.small, marginTop: 5 }}>Verify authenticity at</Text>
        <Text style={{ fontSize: 7.5, color: view.config.accentColor }}>{view.verifyUrl}</Text>
      </View>
    </View>
  );
}

function Details({ view }: { view: CertificateView }) {
  const items: [string, string][] = [['Issued', view.issueDate]];
  if (view.expiryDate) items.push(['Valid until', view.expiryDate]);
  if (view.grade) items.push(['Grade', view.grade]);
  return (
    <View style={{ flexDirection: 'row', gap: 28 }}>
      {items.map(([label, value]) => (
        <View key={label}>
          <Text style={base.label}>{label}</Text>
          <Text style={base.value}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

function Logo({ view, height }: { view: CertificateView; height: number }) {
  if (!view.institutionLogo) return null;
  return (
    <Image src={view.institutionLogo} style={{ height, objectFit: 'contain', marginBottom: 10 }} />
  );
}

const heading = (view: CertificateView) => view.config.heading || 'Certificate of Achievement';

function Classic({ view }: { view: CertificateView }) {
  const { primaryColor, accentColor } = view.config;
  return (
    <View style={{ ...base.page, padding: 22 }}>
      <View style={{ flex: 1, borderWidth: 2, borderColor: primaryColor, padding: 6 }}>
        <View
          style={{
            flex: 1,
            borderWidth: 0.75,
            borderColor: accentColor,
            paddingVertical: 34,
            paddingHorizontal: 56,
            alignItems: 'center',
          }}
        >
          <Logo view={view} height={40} />
          <Text
            style={{
              fontSize: 12,
              fontFamily: 'Times-Bold',
              color: primaryColor,
              letterSpacing: 1,
            }}
          >
            {view.institutionName}
          </Text>
          <Text
            style={{
              fontSize: 11,
              color: accentColor,
              letterSpacing: 4,
              textTransform: 'uppercase',
              marginTop: 18,
              fontFamily: 'Times-Roman',
            }}
          >
            {heading(view)}
          </Text>
          {/* Equal spacers above and below keep the body vertically centred */}
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 12, fontFamily: 'Times-Italic', color: MUTED }}>
            This is to certify that
          </Text>
          <Text
            style={{
              fontSize: 38,
              fontFamily: 'Times-Bold',
              color: primaryColor,
              marginTop: 8,
              textAlign: 'center',
            }}
          >
            {view.recipientName}
          </Text>
          <View
            style={{
              width: 120,
              borderBottomWidth: 0.75,
              borderBottomColor: accentColor,
              marginTop: 10,
            }}
          />
          <Text style={{ fontSize: 11, fontFamily: 'Times-Italic', color: MUTED, marginTop: 14 }}>
            has successfully completed
          </Text>
          <Text
            style={{ fontSize: 18, fontFamily: 'Times-Bold', marginTop: 6, textAlign: 'center' }}
          >
            {view.title}
          </Text>
          {view.description && (
            <Text
              style={{
                fontSize: 9.5,
                color: MUTED,
                marginTop: 8,
                textAlign: 'center',
                maxWidth: 480,
                lineHeight: 1.4,
              }}
            >
              {view.description}
            </Text>
          )}
          <View style={{ marginTop: 18 }}>
            <Details view={view} />
          </View>
          <View style={{ flex: 1 }} />
          <View
            style={{
              width: '100%',
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
            }}
          >
            <Signatures view={view} align="left" />
            <Verification view={view} size={60} />
          </View>
        </View>
      </View>
    </View>
  );
}

function Modern({ view }: { view: CertificateView }) {
  const { primaryColor, accentColor } = view.config;
  return (
    <View style={{ ...base.page, flexDirection: 'row' }}>
      <View style={{ width: 22, backgroundColor: primaryColor }} />
      <View style={{ width: 4, backgroundColor: accentColor }} />
      <View style={{ flex: 1, paddingVertical: 48, paddingHorizontal: 60 }}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
          }}
        >
          <View>
            <Logo view={view} height={34} />
            <Text style={{ fontSize: 11, fontFamily: 'Helvetica-Bold', color: primaryColor }}>
              {view.institutionName}
            </Text>
          </View>
          <Text style={{ ...base.label, color: accentColor, fontFamily: 'Helvetica-Bold' }}>
            {heading(view)}
          </Text>
        </View>
        <View style={{ marginTop: 64 }}>
          <Text style={{ fontSize: 10, color: MUTED }}>Awarded to</Text>
          <Text
            style={{
              fontSize: 38,
              fontFamily: 'Helvetica-Bold',
              color: primaryColor,
              marginTop: 6,
              letterSpacing: -0.5,
            }}
          >
            {view.recipientName}
          </Text>
          <Text style={{ fontSize: 10, color: MUTED, marginTop: 18 }}>
            For successfully completing
          </Text>
          <Text style={{ fontSize: 17, fontFamily: 'Helvetica-Bold', marginTop: 5 }}>
            {view.title}
          </Text>
          {view.description && (
            <Text
              style={{ fontSize: 9.5, color: MUTED, marginTop: 8, maxWidth: 520, lineHeight: 1.45 }}
            >
              {view.description}
            </Text>
          )}
        </View>
        <View style={{ flex: 1 }} />
        <View style={{ borderTopWidth: 0.75, borderTopColor: HAIRLINE, paddingTop: 18 }}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
            }}
          >
            <View style={{ gap: 18 }}>
              <Details view={view} />
              <Signatures view={view} align="left" />
            </View>
            <Verification view={view} />
          </View>
        </View>
      </View>
    </View>
  );
}

function Minimal({ view }: { view: CertificateView }) {
  const { primaryColor, accentColor } = view.config;
  return (
    <View style={{ ...base.page, paddingVertical: 56, paddingHorizontal: 72 }}>
      <View style={{ width: 40, borderTopWidth: 2, borderTopColor: accentColor }} />
      <Text style={{ ...base.label, marginTop: 14 }}>{heading(view)}</Text>
      <Text style={{ fontSize: 9, color: MUTED, marginTop: 4 }}>{view.institutionName}</Text>
      <Text
        style={{
          fontSize: 32,
          fontFamily: 'Helvetica',
          color: primaryColor,
          marginTop: 58,
          letterSpacing: -0.3,
        }}
      >
        {view.recipientName}
      </Text>
      <Text style={{ fontSize: 13, marginTop: 12 }}>{view.title}</Text>
      {view.description && (
        <Text style={{ fontSize: 9, color: MUTED, marginTop: 8, maxWidth: 500, lineHeight: 1.45 }}>
          {view.description}
        </Text>
      )}
      <View style={{ flex: 1 }} />
      <View
        style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}
      >
        <View style={{ gap: 18 }}>
          <Details view={view} />
          <Signatures view={view} align="left" />
        </View>
        <Verification view={view} size={58} />
      </View>
    </View>
  );
}

const LAYOUTS = { CLASSIC: Classic, MODERN: Modern, MINIMAL: Minimal } as const;

export function CertificateDocument({ view }: { view: CertificateView }) {
  const designed = view.layout === 'CUSTOM' ? (view.designed ?? null) : null;
  const Layout = view.layout === 'CUSTOM' ? null : LAYOUTS[view.layout];
  const page = designed ? PAGE_SIZE[designed.design.orientation] : null;
  return (
    <Document
      title={`Certificate ${view.code}`}
      author={view.institutionName}
      subject={view.demo ? `${view.title} [DEMO - UNVERIFIED TEST RECORD]` : view.title}
      creator="CertiChain"
      producer="CertiChain"
      keywords={[
        `certichain ${view.code}`,
        view.demo ? 'demo unverified-test-record' : null,
        view.testNetwork ? 'test-network' : null,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Page
        size={page ? [page.w, page.h] : 'A4'}
        orientation={page ? undefined : 'landscape'}
        style={{ fontFamily: 'Helvetica' }}
      >
        {designed ? <DesignedLayout inputs={designed} /> : Layout ? <Layout view={view} /> : null}
        {view.preview && <Text style={base.previewBand}>PREVIEW · NOT VALID</Text>}
        {view.demo && !view.preview && <Text style={base.previewBand}>DEMO · TEST RECORD</Text>}
        {view.testNetwork && (
          <Text style={base.networkBanner}>
            {`TEST NETWORK · ${view.testNetwork.toUpperCase()} · NOT A PRODUCTION CREDENTIAL`}
          </Text>
        )}
        {view.demo && (
          <Text style={base.demoBanner}>
            DEMO · UNVERIFIED TEST RECORD · NOT ISSUED BY A VERIFIED INSTITUTION
          </Text>
        )}
      </Page>
    </Document>
  );
}
