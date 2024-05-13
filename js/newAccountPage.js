function newAccountPage(options) {
    var me = this;
    me.data = {};
    

    me.init = async function() {
        console.log('init');
        try {
            let directory = await getDirectory();
            me.data.directory = directory;
            me.populate();
            me.startEventListeners();
        } catch (error) {
            console.log(error);
            alert(error);
        }
    };

    me.populate = function() {
        me.populateTermsOfService();
    };

    me.populateTermsOfService = function() {
        let directory = me.data.directory;
        let meta = directory.meta;
        let termsOfService = meta.termsOfService;
        document.querySelector('a.termsOfService').src = termsOfService;
    };

    me.startEventListeners = function() {
        document.addEventListener('submit', function(e) {
            console.log('form submit');
            e.preventDefault();
            me.save();
        });
    };

    me.save = async function() {
        try {
            const keyPair = await generateKeyPair();

            let contacts = [];
            const email = document.querySelector('input[name="email"]').value;
            if (email.length > 0) contacts.push(`mailto:${email}`);
            const termsOfServiceAgreed = document.querySelector('input[name="termsOfServiceAgreed"]').checked;
            const result = await requestNewAccount(contacts, termsOfServiceAgreed, keyPair);
            console.log('result', result);
            document.querySelector('body').innerHTML += `<pre>` + JSON.stringify(result, null, 2) + `</pre>`;
        } catch (error) {
            console.log(error);
            alert(error.toString());
        }
    };

    me.init();
}
var newAccountPage = new newAccountPage();