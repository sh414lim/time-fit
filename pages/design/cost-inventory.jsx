// The editable production workspace replaces the retired interactive prototype.
export default function CostInventoryDesignRedirect(){return null;}
export function getServerSideProps(){return {redirect:{destination:'/costing',permanent:false}};}
