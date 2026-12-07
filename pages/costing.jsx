import dynamic from 'next/dynamic';
import Head from 'next/head';

const Entry = dynamic(()=>import('../src/features/costing/CostInventoryWorkspace.jsx').then(module=>module.CostInventoryEntry),{ ssr:false,loading:()=> <p role="status">원가·재고 화면을 준비하고 있어요.</p> });
export default function CostingPage() {
  return <><Head><title>TimeFit | 메뉴 원가·재고</title><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="robots" content="noindex,nofollow"/></Head><Entry/></>;
}
export function getServerSideProps({ res }) {
  res.setHeader('Cache-Control','private, no-store');
  return { props:{} };
}
