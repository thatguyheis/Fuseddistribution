// Fused Streamer Dashboard: giveaway tracker, stream reports, prize stock by show and the spot value estimator.
import {startDashboard} from './dash-shell.client.js';
import {renderStreamer} from './streamer.client.js';

startDashboard({
  base:'/streamers/',name:'Fused Streamer Dashboard',roleLabel:'Streamer',
  sections:{giveaways:'Giveaways',reports:'Reports',prizes:'Prizes',estimate:'Estimator'},
  titles:{giveaways:'Giveaway tracker',reports:'Stream reports',prizes:'Prize stock',estimate:'Spot & value estimator'},
  dated:['giveaways','estimate'],
  outLinks:actor=>[['/shipping/','Shipping Dashboard','Shipping'],
    ...(['owner','admin'].includes(actor.role)?[['/traders/','Trader Dashboard','Traders'],['/customer-service/','Customer Service Dashboard','Service']]:[])],
  renderSection:renderStreamer
});
