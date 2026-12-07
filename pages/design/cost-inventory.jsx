import Head from 'next/head';
import CostInventoryPreview from '../../src/features/costing/preview/CostInventoryPreview.jsx';

export default function CostInventoryDesignPage() {
  return <>
    <Head><title>TimeFit | 원가·재고 디자인 시안</title><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="robots" content="noindex,nofollow" /></Head>
    <CostInventoryPreview />
  </>;
}

export function getServerSideProps({ res }) {
  if (process.env.NODE_ENV === 'production' && process.env.TIMEFIT_ENABLE_COSTING_DESIGN_PREVIEW !== 'true') return { notFound: true };
  res.setHeader('Cache-Control', 'no-store');
  return { props: {} };
}
