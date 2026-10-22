import {strict as assert} from "assert";
import {APP_LINK, compactSms, SMS_LIMIT, smsFits} from "./sms-text";

const suffix = " Рамзи тасдиқи супоридан: 123456. Рамзро ба курьер танҳо ҳангоми гирифтани фармоиш гӯед.";
for (const name of ["Али", "Абдурахмон Махмадшарифзода".repeat(4)]) {
  for (const address of ["", " Нишонаи гирифтани фармоиш: кӯчаи Рӯдакӣ 123, ошёнаи 4, даромадгоҳи дуюм."]) {
    const original = `Салом! Курьери ZaKi фармоиши шуморо қабул кард. ${name}, тел: +992900123456.${address} Курьер тақрибан пас аз 15 дақиқа мерасад.${suffix}`;
    const text = compactSms(original);
    assert.ok(smsFits(text), `${text.length}: ${text}`);
    assert.ok(text.includes("+992900123456"));
    assert.ok(text.includes("123456"));
    assert.ok(text.includes("ҳангоми гирифтан"));
    assert.ok(text.includes("15 дақ."));
  }
}
for (const details of [
  "Масофа: 123.4 км. Интизорӣ: 125 дақ. (150.25 сомонӣ). ",
  "Навъи хидмат: Нархи таъинкардаи диспетчер. ",
  "Рақами фармоиш: 123456. Масофа: 3.5 км. ",
]) {
  const original = `Фармоиши ZaKi анҷом ёфт. ${details}Маблағи умумӣ: 1234.50 сомонӣ. Барномаи ZaKi-ро боргирӣ кунед: ${APP_LINK} Ташаккур! Рамзи тасдиқи супоридан: 123456.`;
  const text = compactSms(original);
  assert.ok(smsFits(text), `${text.length}: ${text}`);
  for (const value of [APP_LINK, "1234.50", "123456"]) assert.ok(text.includes(value));
  assert.equal(compactSms(text), text);
}
const login = "Код ZaKi: 123456. Действует 5 минут. Никому не сообщайте.";
for (const name of ["Али", "ИмяФамилия".repeat(20)]) {
  const taxi = compactSms(`ZaKi Taxi\nВаш водитель уже назначен.\nВодитель: ${name}\nТелефон: +992900123456\nАвтомобиль: Mercedes Benz E class long model\nЦвет: серебристый металлик\nГосномер: 1234AB01\nСпасибо, что выбрали ZaKi Taxi.`);
  assert.ok(smsFits(taxi), `${taxi.length}: ${taxi}`);
  assert.ok(taxi.includes("+992900123456"));
  assert.ok(taxi.includes("1234AB01"));
}
assert.equal(compactSms(login), login);
assert.ok(smsFits("я".repeat(SMS_LIMIT)));
assert.ok(!smsFits("я".repeat(SMS_LIMIT + 1)));
assert.ok(!smsFits("😀".repeat(68)));
assert.ok(!smsFits(""));
assert.ok(compactSms("Фармоиши ZaKi анҷом ёфт. Маблағи умумӣ: 20 сомонӣ.").includes(APP_LINK));
console.log("SMS length and protected-value checks passed");
