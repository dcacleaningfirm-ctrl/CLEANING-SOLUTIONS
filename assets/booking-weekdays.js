for (const field of document.querySelectorAll('input[name="preferred_date"]')) {
  const validate = () => {
    const day = field.valueAsDate?.getUTCDay();
    field.setCustomValidity(day === 0 || day === 6 ? "Choose a date Monday through Friday." : "");
  };
  field.addEventListener("input", validate);
  field.addEventListener("change", validate);
  validate();
}
