import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {explorationSpotIds,getAreaSpotIds,getExplorationArea,markSpotDiscovered,nextUndiscoveredSpot,routeStopLabels,discoveryReaction} from './exploration';
import {routes,spots} from './data';

test('each exploration area lists its own discoverable spots, including single-spot areas',()=>{
 assert.deepEqual(getAreaSpotIds('motoise-naiku'),['M01','M02','M03','M04']);
 assert.deepEqual(getAreaSpotIds('himurogatake'),['M05']);
 assert.deepEqual(getAreaSpotIds('amanoiwato'),['M06']);
 assert.equal(getExplorationArea('M05'),'himurogatake');
 assert.equal(getExplorationArea('M06'),'amanoiwato');
 assert.deepEqual(explorationSpotIds,['M01','M02','M03','M04','M05','M06']);
});

test('a spot can be discovered once, in any order, and cannot be added twice',()=>{
 let discovered:string[]=[];
 for(const id of ['M03','M01','M04','M02']){
  const result=markSpotDiscovered(discovered,id);
  assert.equal(result.added,true);
  discovered=result.discoveredIds;
 }
 assert.deepEqual(discovered,['M03','M01','M04','M02']);
 assert.equal(markSpotDiscovered(discovered,'M03').added,false);
 assert.equal(markSpotDiscovered(discovered,'M05').added,true);
 assert.equal(markSpotDiscovered(discovered,'unknown').added,false);
});

test('discovery selection skips found spots and reactions distinguish matching from other finds',()=>{
 assert.equal(nextUndiscoveredSpot('motoise-naiku',['M01','M02'],['M01']),'M03');
 assert.equal(nextUndiscoveredSpot('himurogatake',['M05']),undefined);
 assert.match(discoveryReaction(spots.find(spot=>spot.id==='M05')!,true),/あっ、これだ！/);
 assert.match(discoveryReaction(spots.find(spot=>spot.id==='M05')!,false),/そっちが先なの/);
});

test('discovery cards across all areas refer to their supplied photos',()=>{
 const expected:Record<string,string>={M01:'/images/spots/marukosugi.jpg',M02:'/images/spots/kuroki-torii.jpg',M03:'/images/spots/honden.jpg',M04:'/images/spots/ryuto-sugi.jpg',M05:'/images/spots/himurogatake.jpg',M06:'/images/spots/amanoiwato.jpg'};
 for(const id of explorationSpotIds){
  const spot=spots.find(item=>item.id===id)!;
  assert.equal(spot.image,expected[id]);
  assert.equal(existsSync(new URL(`../public${spot.image}`,import.meta.url)),true,`${id} photo should exist`);
 }
});

test('course visit display comes from route spot IDs and app names',()=>{
 const names=Object.fromEntries(spots.map(spot=>[spot.id,spot.name]));
 assert.deepEqual(routeStopLabels(routes[0].spotIds,names),[
  '大江山口内宮駅（出発）','麻呂子スギ','黒木の鳥居','元伊勢内宮皇大神社・本殿','龍灯の杉','日室ヶ岳遥拝所','天岩戸神社','大江山口内宮駅（帰着）',
 ]);
});
