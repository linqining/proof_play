#!/usr/bin/env node
/* Generate the 16 MBTI default avatar SVGs → avatars/<TYPE>.svg */
const fs = require('fs');
const path = require('path');
const { avatarSVG, TYPES } = require('../mbti.js');

const outDir = path.join(__dirname, '..', 'avatars');
fs.mkdirSync(outDir, { recursive: true });

const names = {
  INTJ: 'Architect', INTP: 'Logician', ENTJ: 'Commander', ENTP: 'Debater',
  INFJ: 'Advocate', INFP: 'Mediator', ENFJ: 'Protagonist', ENFP: 'Campaigner',
  ISTJ: 'Logistician', ISFJ: 'Defender', ESTJ: 'Executive', ESFJ: 'Consul',
  ISTP: 'Virtuoso', ISFP: 'Adventurer', ESTP: 'Entrepreneur', ESFP: 'Entertainer',
};

for (const type of Object.keys(TYPES)) {
  let svg = avatarSVG(type, 96);
  // embed title for accessibility
  svg = svg.replace('<svg xmlns', `<svg role="img" aria-label="${type} ${names[type]}" xmlns`);
  fs.writeFileSync(path.join(outDir, `${type}.svg`), svg + '\n');
  console.log(`${type}.svg  ${(fs.statSync(path.join(outDir, `${type}.svg`)).size / 1024).toFixed(1)} KB`);
}
console.log('done:', Object.keys(TYPES).length, 'svgs →', outDir);
