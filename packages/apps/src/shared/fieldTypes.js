/**
 * Each field type in words, as people read it (BS2-7): My data's fields list (AppsTable.vue) shows them as they are, a
 * bot's card asking to add a field in lower case in its sentence (tableTools.js). Never the type's code.
 */
export const FIELD_TYPE_WORDS = Object.freeze({
  text: "Text",
  longtext: "Long text",
  email: "Email",
  phone: "Phone",
  url: "Web address",
  choice: "Choice",
  tags: "Tags",
  number: "Number",
  money: "Money",
  date: "Date",
  datetime: "Date and time",
  yesno: "Yes or no",
  person: "Person in the home",
  link: "Link",
  file: "File",
  image: "Picture",
  sequence: "Sequence number",
  address: "Address",
  colour: "Colour",
  rating: "Rating",
  duration: "Duration",
  time: "Time of day",
  lookup: "Lookup"
});
