const base = { unavailableQuantity: '0', qualityFlags: [], lastCountAt: '2026-12-06T07:30:00+09:00', knownMovementQuantity: '0' };
export const DEMO_ITEMS = [
  { id: 'cheese', name: '모차렐라 치즈', category: '유제품', type: 'raw', color: 'yellow', initials: '치', baseUnit: 'g', displayUnit: 'kg', location: '냉장 1', sku: '2kg / 봉', supplier: '샘플 식자재 A', bookQuantity: '12500', lastCountQuantity: '10000', unavailableQuantity: '500', minimumQuantity: '5000', unitCost: '10', expiry: '2026-12-12', note: '보류 500g · 사용 가능 12.0kg' },
  { id: 'shrimp', name: '냉동 흰다리새우', category: '수산물', type: 'raw', color: 'pink', initials: '새', baseUnit: 'g', displayUnit: 'kg', location: '냉동', sku: '2kg / 팩', supplier: '샘플 수산 B', bookQuantity: '1800', lastCountQuantity: '3000', minimumQuantity: '3000', unitCost: '15', yield: '0.8', expiry: '2027-03-10', note: '손질 수율 80% · 구매량 기준' },
  { id: 'tomato', name: '홀 토마토', category: '농산·가공', type: 'raw', color: 'red', initials: '토', baseUnit: 'g', displayUnit: 'kg', location: '건식 창고', sku: '2.5kg / 캔', supplier: '샘플 식자재 A', bookQuantity: '8000', lastCountQuantity: '8000', minimumQuantity: '10000', unitCost: '4', expiry: '2027-06-30', note: '토마토소스 생산에 사용' },
  { id: 'sauce', name: '토마토소스', category: '소스·프렙', type: 'prep', color: 'orange', initials: '소', baseUnit: 'g', displayUnit: 'kg', location: '주방', sku: '매장 생산 / g', supplier: '매장 프렙', bookQuantity: '2500', lastCountQuantity: '4000', minimumQuantity: '4000', unitCost: '8', expiry: '2026-12-10', note: '재고형 프렙 · 판매 시 소스만 차감' },
  { id: 'dough', name: '피자 도우', category: '반죽·프렙', type: 'prep', color: 'yellow', initials: '도', baseUnit: 'ea', displayUnit: 'ea', location: '냉장 1', sku: '250g / 개', supplier: '매장 프렙', bookQuantity: '24', lastCountQuantity: '30', minimumQuantity: '20', unitCost: '600', expiry: '2026-12-08', note: '사용 기한 확인 · 12월 8일' },
  { id: 'pasta', name: '스파게티 면', category: '면·곡류', type: 'raw', color: 'yellow', initials: '면', baseUnit: 'g', displayUnit: 'kg', location: '건식 창고', sku: '1kg / 봉', supplier: '샘플 식자재 A', bookQuantity: '6500', lastCountQuantity: '8000', minimumQuantity: '4000', unitCost: '5', expiry: '2027-09-30', note: '건면 투입량 기준' },
  { id: 'oil', name: '올리브 오일', category: '오일·조미', type: 'raw', color: 'green', initials: '오', baseUnit: 'mL', displayUnit: 'L', location: '건식 창고', sku: '1L / 병', supplier: '샘플 식자재 A', bookQuantity: '2400', lastCountQuantity: '3000', minimumQuantity: '2000', unitCost: '20', expiry: '2027-03-31', note: '부피 기준 · 중량으로 자동 환산하지 않음' },
  { id: 'garlic', name: '손질 마늘', category: '농산·가공', type: 'raw', color: 'green', initials: '마', baseUnit: 'g', displayUnit: 'kg', location: '냉장 1', sku: '500g / 팩', supplier: '샘플 식자재 A', bookQuantity: '400', lastCountQuantity: '500', minimumQuantity: '200', unitCost: '25', expiry: '2026-12-09', note: '손질 완료 제품' },
  { id: 'cream', name: '동물성 생크림', category: '유제품', type: 'raw', color: 'purple', initials: '크', baseUnit: 'mL', displayUnit: 'L', location: '냉장 1', sku: '1L / 팩', supplier: '샘플 유제품 C', bookQuantity: null, lastCountQuantity: null, minimumQuantity: '2000', unitCost: null, expiry: null, qualityFlags: ['opening_missing'], note: '기초 실사와 매입 단가 확인이 필요해요' },
  { id: 'box', name: '피자 포장 박스', category: '부자재', type: 'packaging', color: 'blue', initials: '박', baseUnit: 'ea', displayUnit: 'ea', location: '건식 창고', sku: '50개 / 묶음', supplier: '샘플 패키지 D', bookQuantity: '42', lastCountQuantity: '50', minimumQuantity: '30', unitCost: '400', expiry: null, note: '포장 판매에만 사용' },
].map(item => ({ ...base, ...item }));

export function createDemoState() {
  return {
    version: 0, demoTime: '2026-12-07T12:00:00+09:00', items: JSON.parse(JSON.stringify(DEMO_ITEMS)),
    receipts: [
      { id: 'delivery-a-1207-01', reference: 'SAMPLE-1207-001', supplier: '샘플 식자재 A', itemId: 'cheese', expectedQuantity: '6000', receivedQuantity: '0', status: 'pending', source: '거래명세서', costStatus: 'confirmed', unitCost: '10', orderedPackages: 3 },
      { id: 'delivery-b-1207-02', reference: 'SAMPLE-1207-002', supplier: '샘플 수산 B', itemId: 'shrimp', expectedQuantity: '4000', receivedQuantity: '0', status: 'pending', source: 'API 형식 예시', costStatus: 'confirmed', unitCost: '15', orderedPackages: 2 },
      { id: 'delivery-c-1207-03', reference: 'SAMPLE-1207-003', supplier: '샘플 유제품 C', itemId: 'cream', expectedQuantity: '2000', receivedQuantity: '0', status: 'pending', source: '영수증', costStatus: 'missing', unitCost: null, orderedPackages: 2 },
    ],
    prepRecipes: [
      { id: 'tomato-sauce-v1', name: '토마토소스', outputItemId: 'sauce', mode: 'stocked', outputQuantity: '4000', inputs: [{ itemId: 'tomato', quantity: '5000' }, { itemId: 'oil', quantity: '600' }] },
    ],
    operations: [
      { id: 'seed-waste', key: 'seed-waste', label: '모차렐라 치즈 폐기', kind: 'waste', postedAt: '2026-12-07T10:30:00+09:00', lines: [{ itemId: 'cheese', quantity: '-500', note: '파손 폐기' }] },
      { id: 'seed-sales', key: 'seed-sales', label: '피자 20개 예상 소모', kind: 'sale', postedAt: '2026-12-07T10:00:00+09:00', lines: [{ itemId: 'cheese', quantity: '-3000', note: '레시피 기준 · 150g × 20개' }] },
      { id: 'seed-receive', key: 'seed-receive', label: '모차렐라 치즈 입고', kind: 'receive', postedAt: '2026-12-06T09:00:00+09:00', lines: [{ itemId: 'cheese', quantity: '6000', note: '실제 수령 2kg × 3봉' }] },
    ],
  };
}

export const DEMO_MENUS = [
  { id: 'shrimp-pasta', name: '새우 토마토 파스타', category: '파스타', sold: 38, grossPrice: '22000', target: 0.30, ingredients: [{ itemId: 'pasta', quantity: '120' }, { itemId: 'shrimp', quantity: '150', label: 'EP 120g / 수율 80%' }, { itemId: 'sauce', quantity: '150' }, { itemId: 'oil', quantity: '15' }, { itemId: 'garlic', quantity: '10' }] },
  { id: 'pizza', name: '마르게리타 피자', category: '피자', sold: 52, grossPrice: '22000', target: 0.25, ingredients: [{ itemId: 'dough', quantity: '1' }, { itemId: 'sauce', quantity: '80' }, { itemId: 'cheese', quantity: '100' }, { itemId: 'oil', quantity: '5' }] },
  { id: 'garlic-pasta', name: '알리오 올리오', category: '파스타', sold: 24, grossPrice: '18000', target: 0.25, ingredients: [{ itemId: 'pasta', quantity: '120' }, { itemId: 'garlic', quantity: '30' }, { itemId: 'oil', quantity: '25' }] },
];
