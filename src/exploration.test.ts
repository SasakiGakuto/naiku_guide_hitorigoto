import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {explorationSpotIds,getAreaSpotIds,getExplorationArea,markSpotDiscovered,nextUndiscoveredSpot,routeStopLabels,discoveryReaction} from './exploration';
import {routes,spots} from './data';

test('each exploration area lists its own discoverable spots, including single-spot areas',()=>{
 assert.deepEqual(getAreaSpotIds('omotesando'),['M01','M07','M08']);
 assert.deepEqual(getAreaSpotIds('motoise-honden'),['M02','M03','M09','M10']);
 assert.deepEqual(getAreaSpotIds('himurogatake'),['M05','M11']);
 assert.deepEqual(getAreaSpotIds('amanoiwato'),['M06','M12','M13']);
 assert.equal(getExplorationArea('M07'),'omotesando');
 assert.equal(getExplorationArea('M03'),'motoise-honden');
 assert.equal(getExplorationArea('M05'),'himurogatake');
 assert.equal(getExplorationArea('M06'),'amanoiwato');
 assert.deepEqual(explorationSpotIds,['M01','M07','M08','M02','M03','M09','M10','M05','M11','M06','M12','M13']);
});

test('a spot can be discovered once, in any order, and cannot be added twice',()=>{
 let discovered:string[]=[];
 for(const id of ['M03','M01','M07','M02']){
  const result=markSpotDiscovered(discovered,id);
  assert.equal(result.added,true);
  discovered=result.discoveredIds;
 }
 assert.deepEqual(discovered,['M03','M01','M07','M02']);
 assert.equal(markSpotDiscovered(discovered,'M03').added,false);
 assert.equal(markSpotDiscovered(discovered,'M05').added,true);
 assert.equal(markSpotDiscovered(discovered,'unknown').added,false);
});

test('discovery selection skips found spots and reactions distinguish matching from other finds',()=>{
 assert.equal(nextUndiscoveredSpot('omotesando',['M01','M07'],['M01']),'M08');
 assert.equal(nextUndiscoveredSpot('himurogatake',['M05','M11']),undefined);
 assert.match(discoveryReaction(spots.find(spot=>spot.id==='M05')!,true),/あっ、これだ！/);
 assert.match(discoveryReaction(spots.find(spot=>spot.id==='M05')!,false),/そっちが先なの/);
});

test('discovery cards across all areas refer to their supplied photos',()=>{
 const expected:Record<string,string>={M01:'/images/spots/marukosugi.jpg',M02:'/images/spots/kuroki-torii.jpg',M03:'/images/spots/honden.jpg',M05:'/images/spots/himurogatake.jpg',M06:'/images/spots/amanoiwato.jpg',M07:'/images/spots/mikado-shrine.jpg',M08:'/images/spots/kane-no-naru-ishi.jpg',M09:'/images/spots/komiya.jpg',M10:'/images/spots/miwakae-garden.jpg',M11:'/images/spots/junshoku-hi.jpg',M12:'/images/spots/gozaishi.jpg',M13:'/images/spots/ubugama-yohai.jpg'};
 for(const id of explorationSpotIds){
  const spot=spots.find(item=>item.id===id)!;
  assert.equal(spot.image,expected[id]);
  assert.equal(existsSync(new URL(`../public${spot.image}`,import.meta.url)),true,`${id} photo should exist`);
 }
});

test('course visit display comes from route spot IDs and app names',()=>{
 const names=Object.fromEntries(spots.map(spot=>[spot.id,spot.name]));
 assert.deepEqual(routeStopLabels(routes[0].spotIds,names),[
  '大江山口内宮駅（出発）','麻呂子スギ','御門神社','カネのなる石','黒木の鳥居','小宮','元伊勢内宮本殿','御若叡の森の御庭','一願さん','御巡幸記念植樹碑','天岩戸神社本殿','御座石','産釜遥拝所','大江山口内宮駅（帰着）',
 ]);
});
