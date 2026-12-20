/** ช่องแผนก: พิมพ์เองได้ หรือกดลูกศรเลือกจากแผนกที่มีอยู่แล้ว */
export function DepartmentInput({ departments, defaultValue, readOnly, name = "department", placeholder }: { departments: string[]; defaultValue?: string; readOnly?: boolean; name?: string; placeholder?: string }) {
  const id = `dept-${name}`;
  return (
    <>
      <input name={name} className="inp" list={id} defaultValue={defaultValue} readOnly={readOnly} placeholder={placeholder} autoComplete="off" />
      <datalist id={id}>{departments.map((d) => <option key={d} value={d} />)}</datalist>
    </>
  );
}
