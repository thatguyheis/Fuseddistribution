// Fused Trader Dashboard: spot quotes, call list, trader inventory and add-on sales.
import {startDashboard} from './dash-shell.client.js';
import {renderTrader} from './trader.client.js';

startDashboard({
  base:'/traders/',name:'Fused Trader Dashboard',roleLabel:'Trader',
  sections:{quotes:'Quotes',calls:'Call list',stock:'Inventory',sales:'Sales'},
  titles:{quotes:'Spot & quick quotes',calls:'Call list',stock:'Trader inventory',sales:'Add-on sales'},
  dated:['quotes'],
  outLinks:actor=>[['/shipping/','Shipping Dashboard','Shipping'],
    ...(['owner','admin'].includes(actor.role)?[['/streamers/','Streamer Dashboard','Streamers'],['/customer-service/','Customer Service Dashboard','Service']]:[])],
  renderSection:renderTrader
});
