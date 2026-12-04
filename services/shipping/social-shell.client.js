// Fused Social Media Dashboard: staff send coin requests with photos; Owner, Admin and
// Social media staff review every request and open or download the photos.
import {startDashboard} from './dash-shell.client.js';
import {renderSocial} from './social.client.js';

startDashboard({
  dept:'social',base:'/social/',name:'Fused Social Media Dashboard',roleLabel:{social:'Social media',office:'Data entry',host:'Streamer'},
  sections:{requests:'Requests',send:'New request'},
  titles:{requests:'Requests and photos',send:'Send a request'},
  visible:state=>state.canReview?['requests','send']:['send'],
  renderSection:renderSocial
});
