import json

# 1) A new company's settings start with insurance OFF. Existing rows are not touched.
p = 'src/lib/services/hr/hr-settings-service.ts'
s = open(p, encoding='utf-8').read()
old = '''        insuranceEnabled: true,'''
new = '''        // Off by default, deliberately. Turning insurance on charges every
        // marked employee's salary, so it is the owner's decision, not a default:
        // a company created tonight must not start deducting on its first sheet.
        insuranceEnabled: false,'''
assert s.count(old) == 1
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)

# 2) The sentence on the screen: the company switch now decides whether the
#    deduction applies at all, and the employee flag decides who.
ar = open('src/i18n/ar.json', encoding='utf-8').read()
en = open('src/i18n/en.json', encoding='utf-8').read()

ar_old = '"insuranceReachesMarkedEmployeesOnly": "المعدلات دي لوحدها مش كفاية: كل موظف لازم يتعلّم في شاشته إنه «مشمول تأمينات» أو «مشمول ضريبة». اللي مش متعلّم ما بيتخصمش منه حاجة، والمرتب بيتحسب زي ما هو — عشان كده الأرقام الحالية كلها صفر.",'
en_old = '"insuranceReachesMarkedEmployeesOnly": "These rates reach nobody on their own: each employee has to be marked as covered on his own form. An unmarked employee has nothing deducted and his salary is paid as it is."'
ar_new = '"insuranceReachesMarkedEmployeesOnly": "المعدلات دي لوحدها مش كفاية، وفيه سويتشين فوق بيقرروا الحاجة نفسها: «تطبيق التأمينات» و«تطبيق ضريبة كسب العمل». لو السويتش مقفول، مفيش خصم خالص على أي موظف مهما كان متعلّم. ولو السويتش مفتوح، كل موظف لازم يكون متعلّم في شاشته إنه «مشمول تأمينات» أو «مشمول ضريبة» — اللي مش متعلّم ما بيتخصمش منه حاجة، والمرتب بيتحسب زي ما هو.",'
en_new = '"insuranceReachesMarkedEmployeesOnly": "These rates reach nobody on their own: the two switches above decide whether the deduction applies at all. With the switch off, nothing is deducted from anyone, marked or not. With it on, each employee still has to be marked as covered on his own form; an unmarked employee has nothing deducted and his salary is paid as it is.",'

assert ar.count(ar_old) == 1, ar.count(ar_old)
assert en.count(en_old) == 1, en.count(en_old)
ar = ar.replace(ar_old, ar_new, 1)
en = en.replace(en_old, en_new, 1)

# Labels for the two switches.
ar_anchor = '"socialInsuranceAndIncomeTax":'
i = ar.index(ar_anchor)
ar = ar[:i] + '"applySocialInsurance": "تطبيق التأمينات الاجتماعية",\n    "applyIncomeTax": "تطبيق ضريبة كسب العمل",\n    "switchOffMeansNoDeduction": "مقفول يعني مفيش خصم على أي موظف، حتى لو متعلّم إنه مشمول.",\n    ' + ar[i:]
j = en.index(ar_anchor)
en = en[:j] + '"applySocialInsurance": "Apply social insurance",\n    "applyIncomeTax": "Apply income tax",\n    "switchOffMeansNoDeduction": "Off means nothing is deducted from anyone, even an employee marked as covered.",\n    ' + en[j:]

json.loads(ar)
json.loads(en)
open('src/i18n/ar.json', 'w', encoding='utf-8').write(ar)
open('src/i18n/en.json', 'w', encoding='utf-8').write(en)

# 3) The switches themselves, above the rates.
p2 = 'src/app/(dashboard)/hr/payroll/page.tsx'
s2 = open(p2, encoding='utf-8').read()
old_block = '''                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                  {t("ui.insuranceReachesMarkedEmployeesOnly")}
                </p>'''
new_block = '''                {/* The company switch the rates never had. Off means nothing is
                    deducted from anyone; on means each employee still has to be
                    marked on his own form. Both were true in the code and only
                    one of them was visible on a screen. */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label htmlFor="insuranceEnabled" className="flex items-start gap-2 rounded-lg border border-gray-200 p-3 text-sm">
                    <input
                      id="insuranceEnabled"
                      type="checkbox"
                      checked={Boolean(settings.insuranceEnabled)}
                      onChange={(e) => setSettings({ ...settings, insuranceEnabled: e.target.checked })}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>
                      <span className="block font-semibold text-gray-800">{t("ui.applySocialInsurance")}</span>
                      <span className="block text-xs text-gray-500">{t("ui.switchOffMeansNoDeduction")}</span>
                    </span>
                  </label>
                  <label htmlFor="taxEnabled" className="flex items-start gap-2 rounded-lg border border-gray-200 p-3 text-sm">
                    <input
                      id="taxEnabled"
                      type="checkbox"
                      checked={Boolean(settings.taxEnabled)}
                      onChange={(e) => setSettings({ ...settings, taxEnabled: e.target.checked })}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>
                      <span className="block font-semibold text-gray-800">{t("ui.applyIncomeTax")}</span>
                      <span className="block text-xs text-gray-500">{t("ui.switchOffMeansNoDeduction")}</span>
                    </span>
                  </label>
                </div>
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                  {t("ui.insuranceReachesMarkedEmployeesOnly")}
                </p>'''
assert s2.count(old_block) == 1
s2 = s2.replace(old_block, new_block, 1)
open(p2, 'w', encoding='utf-8').write(s2)
print('ok')
